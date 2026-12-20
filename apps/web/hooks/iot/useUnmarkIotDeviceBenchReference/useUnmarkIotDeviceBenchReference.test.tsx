import { orpc } from "@/lib/orpc";
import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { describe, it, expect, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { useUnmarkIotDeviceBenchReference } from "./useUnmarkIotDeviceBenchReference";

describe("useUnmarkIotDeviceBenchReference", () => {
  it("removes the mark by device id and calls onSuccess", async () => {
    const spy = server.mount(contract.iot.unmarkIotDeviceBenchReference, {
      body: createIotDevice(),
    });

    const onSuccess = vi.fn();
    const { result } = renderHook(() => useUnmarkIotDeviceBenchReference({ onSuccess }));

    act(() => {
      result.current.mutate({ deviceId: "dev-9" });
    });

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
    expect(spy.params.deviceId).toBe("dev-9");
  });

  it("refreshes the device and the device list", async () => {
    server.mount(contract.iot.unmarkIotDeviceBenchReference, { body: createIotDevice() });
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useUnmarkIotDeviceBenchReference(), { queryClient });

    act(() => {
      result.current.mutate({ deviceId: "dev-9" });
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.iot.listIotDevices.key() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.iot.getIotDevice.key() });
  });

  it("surfaces a refused removal", async () => {
    server.mount(contract.iot.unmarkIotDeviceBenchReference, { status: 403 });

    const { result } = renderHook(() => useUnmarkIotDeviceBenchReference());

    act(() => {
      result.current.mutate({ deviceId: "dev-9" });
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
