import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useIotDeviceLookup } from "./useIotDeviceLookup";

describe("useIotDeviceLookup", () => {
  it("asks by the family and serial the unit reported", async () => {
    const device = createIotDevice({ deviceType: "minipar", serialNumber: "A4:CF:12:AA:93:B0" });
    const spy = server.mount(contract.iot.lookupIotDevice, { body: { device } });

    const { result } = renderHook(() => useIotDeviceLookup("minipar", "a4cf12aa93b0"));

    await waitFor(() => {
      expect(result.current.data?.device?.id).toBe(device.id);
    });
    expect(spy.calls[0]?.query).toEqual({ deviceType: "minipar", serialNumber: "a4cf12aa93b0" });
  });

  it("asks nothing until there is a serial", () => {
    const spy = server.mount(contract.iot.lookupIotDevice, { body: { device: null } });

    const { result } = renderHook(() => useIotDeviceLookup("minipar", null));

    expect(result.current.fetchStatus).toBe("idle");
    expect(spy.called).toBe(false);
  });
});
