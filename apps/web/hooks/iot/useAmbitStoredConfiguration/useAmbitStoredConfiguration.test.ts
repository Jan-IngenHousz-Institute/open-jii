import { act, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import type { AmbitDeviceState } from "@repo/iot";
import { AmbitDriver, MiniParDriver } from "@repo/iot";

import { useAmbitStoredConfiguration } from "./useAmbitStoredConfiguration";

const STATE: AmbitDeviceState = {
  family: "ambit",
  mac: "f5e4d3c2b1a0",
  firmwareVersion: "1.1.4",
  name: "Ambit 01",
  coefficients: { spec: 1.1893 },
  spectralCalibration: { reported: false },
  isComplete: false,
};

function ambitReading(read: () => Promise<AmbitDeviceState>) {
  const driver = new AmbitDriver();
  const readDeviceState = vi.spyOn(driver, "readDeviceState").mockImplementation(read);
  return { driver, readDeviceState };
}

describe("useAmbitStoredConfiguration", () => {
  it("waits for the restart, then holds what the unit reported", async () => {
    let finish: (state: AmbitDeviceState) => void = () => undefined;
    const { driver } = ambitReading(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );

    const { result } = renderHook(() => useAmbitStoredConfiguration(driver, true));

    await waitFor(() => expect(result.current.read).toEqual({ kind: "reading" }));

    act(() => finish(STATE));

    await waitFor(() => expect(result.current.read).toEqual({ kind: "read", state: STATE }));
  });

  // A unit that never comes back has to end on a message the operator can act on.
  it("ends with the reason when the unit never comes back", async () => {
    const { driver } = ambitReading(() => Promise.reject(new Error("Response timeout")));

    const { result } = renderHook(() => useAmbitStoredConfiguration(driver, true));

    await waitFor(() =>
      expect(result.current.read).toEqual({ kind: "failed", message: "Response timeout" }),
    );
  });

  it("restarts the unit again when asked to", async () => {
    const { driver, readDeviceState } = ambitReading(() =>
      Promise.reject(new Error("Response timeout")),
    );
    const { result } = renderHook(() => useAmbitStoredConfiguration(driver, true));
    await waitFor(() => expect(result.current.read.kind).toBe("failed"));

    readDeviceState.mockResolvedValue(STATE);
    act(() => result.current.retry());

    await waitFor(() => expect(result.current.read).toEqual({ kind: "read", state: STATE }));
    expect(readDeviceState).toHaveBeenCalledTimes(2);
  });

  // Every restart costs the unit up to 20 seconds, so a render must not start another.
  it("restarts the unit once however often it renders", async () => {
    const { driver, readDeviceState } = ambitReading(() => Promise.resolve(STATE));
    const { result, rerender } = renderHook(() => useAmbitStoredConfiguration(driver, true));

    rerender();
    rerender();

    await waitFor(() => expect(result.current.read.kind).toBe("read"));
    expect(readDeviceState).toHaveBeenCalledTimes(1);
  });

  it("reads nothing from another family", () => {
    const { result } = renderHook(() => useAmbitStoredConfiguration(new MiniParDriver(), true));

    expect(result.current.read).toEqual({ kind: "notNeeded" });
  });

  it("reads nothing for a session that does not measure", () => {
    const { driver, readDeviceState } = ambitReading(() => Promise.resolve(STATE));

    const { result } = renderHook(() => useAmbitStoredConfiguration(driver, false));

    expect(result.current.read).toEqual({ kind: "notNeeded" });
    expect(readDeviceState).not.toHaveBeenCalled();
  });
});
