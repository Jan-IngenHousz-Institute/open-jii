import { createFlashAction } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useDeviceActions } from "./useDeviceActions";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

function page(items: ReturnType<typeof createFlashAction>[]) {
  return { items, page: 1, pageSize: 20, totalPages: 1, totalCount: items.length };
}

describe("useDeviceActions", () => {
  it("reads one page of the device's actions of one kind", async () => {
    const spy = server.mount(contract.iot.listDeviceActions, {
      body: page([createFlashAction({ deviceId: DEVICE_ID })]),
    });

    const { result } = renderHook(() => useDeviceActions(DEVICE_ID, "flash", 2));

    await waitFor(() => {
      expect(result.current.data?.items).toHaveLength(1);
    });
    expect(spy.params.deviceId).toBe(DEVICE_ID);
    expect(spy.calls[0].query).toMatchObject({ kind: "flash", page: "2" });
  });

  it("surfaces a failure", async () => {
    server.mount(contract.iot.listDeviceActions, { status: 500 });

    const { result } = renderHook(() => useDeviceActions(DEVICE_ID, "flash", 1));

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
