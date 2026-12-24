import { useDeviceActions } from "@/hooks/iot/useDeviceActions/useDeviceActions";
import { useIotDeviceGroupLatestActions } from "@/hooks/iot/useIotDeviceGroupLatestActions/useIotDeviceGroupLatestActions";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useRefreshDeviceActions } from "./useRefreshDeviceActions";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const GROUP_ID = "22222222-2222-4222-8222-222222222222";

describe("useRefreshDeviceActions", () => {
  it("reads a device's own list and its group's latest actions again, once each", async () => {
    const ofDevice = server.mount(contract.iot.listDeviceActions, {
      body: { items: [], page: 1, pageSize: 20, totalPages: 1, totalCount: 0 },
    });
    const ofGroup = server.mount(contract.iot.listIotDeviceGroupLatestActions, { body: [] });
    const { result } = renderHook(() => {
      useDeviceActions(DEVICE_ID, "flash", 1);
      useIotDeviceGroupLatestActions(GROUP_ID);
      return useRefreshDeviceActions();
    });
    await waitFor(() => {
      expect([ofDevice.calls.length, ofGroup.calls.length]).toEqual([1, 1]);
    });

    await act(() => result.current());

    expect([ofDevice.calls.length, ofGroup.calls.length]).toEqual([2, 2]);
  });
});
