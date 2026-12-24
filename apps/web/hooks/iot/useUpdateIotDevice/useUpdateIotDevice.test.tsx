import { orpc } from "@/lib/orpc";
import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { useUpdateIotDevice } from "./useUpdateIotDevice";

describe("useUpdateIotDevice", () => {
  it("sends the new name against the device", async () => {
    const update = server.mount(contract.iot.updateIotDevice, {
      body: createIotDevice({ name: "Ambit 01" }),
    });

    const { result } = renderHook(() => useUpdateIotDevice());

    act(() => {
      result.current.mutate({ deviceId: "dev-9", name: "Ambit 01" });
    });

    await waitFor(() => {
      expect(update.called).toBe(true);
    });
    expect(update.params.deviceId).toBe("dev-9");
    expect(update.body).toEqual({ name: "Ambit 01" });
  });

  it("refreshes every roster that shows the device's name", async () => {
    server.mount(contract.iot.updateIotDevice, { body: createIotDevice({ name: "Ambit 01" }) });
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useUpdateIotDevice(), { queryClient });

    act(() => {
      result.current.mutate({ deviceId: "dev-9", name: "Ambit 01" });
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.iot.getIotDevice.key() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.iot.listIotDevices.key() });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: orpc.iot.listIotDeviceGroupMembers.key(),
    });
  });

  it("surfaces a refused rename", async () => {
    server.mount(contract.iot.updateIotDevice, { status: 403 });

    const { result } = renderHook(() => useUpdateIotDevice());

    act(() => {
      result.current.mutate({ deviceId: "dev-9", name: "Ambit 01" });
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
