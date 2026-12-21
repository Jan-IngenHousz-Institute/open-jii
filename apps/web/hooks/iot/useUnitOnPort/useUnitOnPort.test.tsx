import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useUnitOnPort } from "./useUnitOnPort";

describe("useUnitOnPort", () => {
  it("is the device the lookup found, without reading the device list", async () => {
    const device = createIotDevice({ deviceType: "ambit", serialNumber: "A4:CF:12:AA:93:B0" });
    server.mount(contract.iot.lookupIotDevice, { body: { device } });
    const list = server.mount(contract.iot.listIotDevices, { body: [device] });

    const { result } = renderHook(() => useUnitOnPort("a4cf12aa93b0", "ambit"));

    await waitFor(() => {
      expect(result.current.unit).toMatchObject({ kind: "registered", device: { id: device.id } });
    });
    expect(list.called).toBe(false);
  });

  it("says nobody registered a unit the lookup did not find", async () => {
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    const list = server.mount(contract.iot.listIotDevices, { body: [] });

    const { result } = renderHook(() => useUnitOnPort("ff:ff:ff:ff:ff:ff", "ambit"));

    await waitFor(() => {
      expect(result.current.unit).toEqual({
        kind: "unregistered",
        serial: "ff:ff:ff:ff:ff:ff",
        uncomparable: [],
      });
    });
    expect(list.called).toBe(false);
  });

  it("reads the device list for a MiniPAR the lookup missed, for those it may be", async () => {
    const typed = createIotDevice({ deviceType: "minipar", serialNumber: "MP-07" });
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    server.mount(contract.iot.listIotDevices, { body: [typed] });

    const { result } = renderHook(() => useUnitOnPort("A4:CF:12:6B:3E:01", "minipar"));

    await waitFor(() => {
      expect(result.current.unit).toMatchObject({
        kind: "unregistered",
        uncomparable: [{ id: typed.id }],
      });
    });
  });

  it("asks the device list again on retry once it failed", async () => {
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    server.mount(contract.iot.listIotDevices, { status: 500 });

    const { result } = renderHook(() => useUnitOnPort("A4:CF:12:6B:3E:01", "minipar"));

    await waitFor(() => {
      expect(result.current.unit).toMatchObject({ kind: "failed" });
    });

    server.mount(contract.iot.listIotDevices, { body: [] });
    act(() => {
      result.current.retry();
    });

    await waitFor(() => {
      expect(result.current.unit).toMatchObject({ kind: "unregistered", uncomparable: [] });
    });
  });

  it("holds a MultispeQ's four bytes against the device list, and never looks them up", async () => {
    const device = createIotDevice({ deviceType: "multispeq", serialNumber: "A0:B1:C2:D3:E4:F5" });
    const lookup = server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    server.mount(contract.iot.listIotDevices, { body: [device] });

    const { result } = renderHook(() => useUnitOnPort("a0:b1:c2:d3", "multispeq"));

    await waitFor(() => {
      expect(result.current.unit).toMatchObject({ kind: "partial", fits: [{ id: device.id }] });
    });
    expect(lookup.called).toBe(false);
  });

  it("says the platform failed to answer, and asks again on retry", async () => {
    const device = createIotDevice({ deviceType: "ambit", serialNumber: "A4:CF:12:AA:93:B0" });
    server.mount(contract.iot.lookupIotDevice, { status: 500 });

    const { result } = renderHook(() => useUnitOnPort("a4cf12aa93b0", "ambit"));

    await waitFor(() => {
      expect(result.current.unit).toEqual({ kind: "failed", serial: "a4cf12aa93b0" });
    });

    server.mount(contract.iot.lookupIotDevice, { body: { device } });
    act(() => {
      result.current.retry();
    });

    await waitFor(() => {
      expect(result.current.unit).toMatchObject({ kind: "registered", device: { id: device.id } });
    });
  });

  it("asks nothing when switched off", () => {
    const lookup = server.mount(contract.iot.lookupIotDevice, { body: { device: null } });

    const { result } = renderHook(() => useUnitOnPort("a4cf12aa93b0", "ambit", { enabled: false }));

    expect(result.current.unit).toEqual({ kind: "unchecked", serial: "a4cf12aa93b0" });
    expect(lookup.called).toBe(false);
  });
});
