import { describe, expect, it, vi } from "vitest";
import type { DeviceExecutorEntry } from "~/features/connection/stores/use-scanner-command-executor-store";
import type { Device } from "~/shared/types/device";

import type { DeviceIdentity } from "@repo/iot";

import { runConnection } from "./run-connection";

const PORT: Device = { type: "usb", id: "1002", name: "MiniPAR" };
const MINIPAR: DeviceIdentity = { family: "minipar", deviceId: "A4:CF:12:6B:3E:01", raw: {} };

function entryOf(device: Device, identity: DeviceIdentity | undefined): DeviceExecutorEntry {
  return {
    device,
    identity,
    executor: {
      execute: vi.fn(),
      cancel: vi.fn(),
      getIdentity: vi.fn(),
      readSerialOverInfo: vi.fn(),
      onProgress: vi.fn(),
      calibrationDriver: vi.fn(),
      destroy: vi.fn(),
    },
    isExecuting: false,
    isCancelled: false,
    error: undefined,
    commandResponse: undefined,
    progress: undefined,
    scanStartedAt: undefined,
  };
}

function connected(...entries: DeviceExecutorEntry[]) {
  return new Map(entries.map((entry) => [entry.device.id, entry]));
}

describe("runConnection", () => {
  it("is the connection the run started on", () => {
    const entry = entryOf(PORT, MINIPAR);

    expect(runConnection(connected(entry), PORT, MINIPAR)).toBe(entry);
  });

  it("is none once the sensor is disconnected", () => {
    expect(runConnection(connected(), PORT, MINIPAR)).toBeUndefined();
  });

  it("follows the sensor to the port number it came back under", () => {
    const again = entryOf({ ...PORT, id: "1005" }, MINIPAR);

    expect(runConnection(connected(again), PORT, MINIPAR)).toBe(again);
  });

  it("never takes another sensor on the same port for the run's", () => {
    const other = entryOf(PORT, { ...MINIPAR, deviceId: "A4:CF:12:6B:3E:99" });
    const otherFamily = entryOf(PORT, { ...MINIPAR, family: "multispeq" });

    expect(runConnection(connected(other), PORT, MINIPAR)).toBeUndefined();
    expect(runConnection(connected(otherFamily), PORT, MINIPAR)).toBeUndefined();
  });

  it("waits for the handshake to name what is on the port", () => {
    expect(runConnection(connected(entryOf(PORT, undefined)), PORT, MINIPAR)).toBeUndefined();
  });

  it("looks for a sensor that reports no serial on its own port only", () => {
    const ambit: DeviceIdentity = { family: "ambit", raw: {} };
    const samePort = entryOf(PORT, ambit);
    const neighbour = entryOf({ ...PORT, id: "1005" }, ambit);

    expect(runConnection(connected(samePort), PORT, ambit)).toBe(samePort);
    expect(runConnection(connected(neighbour), PORT, ambit)).toBeUndefined();
  });
});
