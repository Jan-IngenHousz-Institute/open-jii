import { useIotDeviceGroupLatestActions } from "@/hooks/iot/useIotDeviceGroupLatestActions/useIotDeviceGroupLatestActions";
import { createDeviceGroupMember } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useAddIotDeviceGroupMembers } from "./useAddIotDeviceGroupMembers";

vi.mock("@repo/ui/hooks/use-toast", () => ({ toast: vi.fn() }));

const GROUP_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE_ID = "22222222-2222-4222-8222-222222222222";

describe("useAddIotDeviceGroupMembers", () => {
  it("sends the batch to the group's roster route", async () => {
    const spy = server.mount(contract.iot.addIotDeviceGroupMembers, {
      body: [createDeviceGroupMember({ deviceId: DEVICE_ID })],
    });

    const { result } = renderHook(() => useAddIotDeviceGroupMembers());

    act(() => {
      result.current.mutate({ groupId: GROUP_ID, deviceIds: [DEVICE_ID] });
    });

    await waitFor(() => {
      expect(spy.body).toMatchObject({ deviceIds: [DEVICE_ID] });
    });
    expect(spy.params.groupId).toBe(GROUP_ID);
  });

  it("reads the group's latest actions again, for a device flashed before it joined", async () => {
    server.mount(contract.iot.addIotDeviceGroupMembers, {
      body: [createDeviceGroupMember({ deviceId: DEVICE_ID })],
    });
    const latestReads = server.mount(contract.iot.listIotDeviceGroupLatestActions, { body: [] });
    const { result } = renderHook(() => {
      useIotDeviceGroupLatestActions(GROUP_ID);
      return useAddIotDeviceGroupMembers();
    });
    await waitFor(() => {
      expect(latestReads.calls).toHaveLength(1);
    });

    await act(() => result.current.mutateAsync({ groupId: GROUP_ID, deviceIds: [DEVICE_ID] }));

    expect(latestReads.calls).toHaveLength(2);
  });

  it("surfaces an error response", async () => {
    server.mount(contract.iot.addIotDeviceGroupMembers, { status: 403 });

    const { result } = renderHook(() => useAddIotDeviceGroupMembers());

    act(() => {
      result.current.mutate({ groupId: GROUP_ID, deviceIds: [DEVICE_ID] });
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });

  it("toasts a failure app-wide by default", async () => {
    server.mount(contract.iot.addIotDeviceGroupMembers, { status: 403 });

    const { result } = renderHookWithoutProviders(() => useAddIotDeviceGroupMembers(), {
      wrapper: QueryProvider,
    });

    await expect(
      result.current.mutateAsync({ groupId: GROUP_ID, deviceIds: [DEVICE_ID] }),
    ).rejects.toBeDefined();
    expect(toast).toHaveBeenCalled();
  });

  it("leaves a failure to a caller that shows it itself", async () => {
    server.mount(contract.iot.addIotDeviceGroupMembers, { status: 403 });

    const { result } = renderHookWithoutProviders(
      () => useAddIotDeviceGroupMembers({ errorToast: false }),
      { wrapper: QueryProvider },
    );

    await expect(
      result.current.mutateAsync({ groupId: GROUP_ID, deviceIds: [DEVICE_ID] }),
    ).rejects.toBeDefined();
    expect(toast).not.toHaveBeenCalled();
  });
});
