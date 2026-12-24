import { useIotDeviceGroupLatestActions } from "@/hooks/iot/useIotDeviceGroupLatestActions/useIotDeviceGroupLatestActions";
import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { describe, it, expect, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type {
  BulkRegisterIotDevicesBody,
  BulkRegisterIotDevicesResult,
} from "@repo/api/domains/iot/iot.schema";

import { useBulkRegisterIotDevices } from "./useBulkRegisterIotDevices";

const GROUP_ID = "11111111-1111-4111-8111-111111111111";

const body: BulkRegisterIotDevicesBody = {
  devices: [{ serialNumber: "E8:F6:0A:B1:1D:D4" }, { serialNumber: "E8:F6:0A:B1:1D:D5" }],
  deviceType: "ambyte",
};

const resultBody: BulkRegisterIotDevicesResult = {
  devices: [
    { serialNumber: "E8:F6:0A:B1:1D:D4", device: createIotDevice(), error: null, reason: null },
    { serialNumber: "E8:F6:0A:B1:1D:D5", device: createIotDevice(), error: null, reason: null },
  ],
  groupId: null,
  groupError: null,
};

describe("useBulkRegisterIotDevices", () => {
  it("sends the batch body", async () => {
    const spy = server.mount(contract.iot.bulkRegisterIotDevices, { body: resultBody });

    const { result } = renderHook(() => useBulkRegisterIotDevices());

    act(() => {
      result.current.mutate(body);
    });

    await waitFor(() => {
      expect(spy.body).toMatchObject(body);
    });
  });

  it("calls onSuccess with the batch result", async () => {
    server.mount(contract.iot.bulkRegisterIotDevices, { body: resultBody });

    const onSuccess = vi.fn();
    const { result } = renderHook(() => useBulkRegisterIotDevices({ onSuccess }));

    act(() => {
      result.current.mutate(body);
    });

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(resultBody);
    });
  });

  it("reads the latest actions of the group again that the batch joins", async () => {
    server.mount(contract.iot.bulkRegisterIotDevices, {
      body: { ...resultBody, groupId: GROUP_ID },
    });
    const latestReads = server.mount(contract.iot.listIotDeviceGroupLatestActions, { body: [] });
    const { result } = renderHook(() => {
      useIotDeviceGroupLatestActions(GROUP_ID);
      return useBulkRegisterIotDevices();
    });
    await waitFor(() => {
      expect(latestReads.calls).toHaveLength(1);
    });

    await act(() => result.current.mutateAsync({ ...body, group: { groupId: GROUP_ID } }));

    expect(latestReads.calls).toHaveLength(2);
  });

  it("surfaces an error response", async () => {
    server.mount(contract.iot.bulkRegisterIotDevices, { status: 403 });

    const { result } = renderHook(() => useBulkRegisterIotDevices());

    act(() => {
      result.current.mutate(body);
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
