import { useIotDeviceLookup } from "@/hooks/iot/useIotDeviceLookup/useIotDeviceLookup";
import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import type { RegisterIotDeviceBody } from "@repo/api/domains/iot/iot.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { useRegisterIotDevice } from "./useRegisterIotDevice";

const body: RegisterIotDeviceBody = {
  serialNumber: "E8:F6:0A:B1:1D:D4",
  deviceType: "ambyte",
  name: "Greenhouse 1",
};

describe("useRegisterIotDevice", () => {
  it("sends the registration body", async () => {
    const spy = server.mount(contract.iot.registerIotDevice, { body: createIotDevice() });

    const { result } = renderHook(() => useRegisterIotDevice());

    act(() => {
      result.current.mutate(body);
    });

    await waitFor(() => {
      expect(spy.body).toMatchObject(body);
    });
  });

  it("calls onSuccess with the created device", async () => {
    server.mount(contract.iot.registerIotDevice, { body: createIotDevice({ id: "new-1" }) });

    const onSuccess = vi.fn();
    const { result } = renderHook(() => useRegisterIotDevice({ onSuccess }));

    act(() => {
      result.current.mutate(body);
    });

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: "new-1" }));
    });
  });

  it("looks units up again once the device is registered", async () => {
    server.mount(contract.iot.registerIotDevice, { body: createIotDevice({ id: "new-1" }) });
    let found: unknown = null;
    const lookup = server.mount(contract.iot.lookupIotDevice, { body: () => ({ device: found }) });

    const { result } = renderHook(() => ({
      lookup: useIotDeviceLookup("ambyte", "E8:F6:0A:B1:1D:D4"),
      register: useRegisterIotDevice(),
    }));
    await waitFor(() => {
      expect(result.current.lookup.data).toEqual({ device: null });
    });

    found = createIotDevice({ id: "new-1" });
    act(() => {
      result.current.register.mutate(body);
    });

    await waitFor(() => {
      expect(result.current.lookup.data?.device?.id).toBe("new-1");
    });
    expect(lookup.calls).toHaveLength(2);
  });

  it("surfaces a conflict error", async () => {
    server.mount(contract.iot.registerIotDevice, { status: 409 });

    const { result } = renderHook(() => useRegisterIotDevice());

    act(() => {
      result.current.mutate(body);
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });

  it("leaves a refusal to the dialog instead of the app-wide toast", async () => {
    server.mount(contract.iot.registerIotDevice, { status: 409 });

    const { result } = renderHookWithoutProviders(() => useRegisterIotDevice(), {
      wrapper: QueryProvider,
    });

    await expect(result.current.mutateAsync(body)).rejects.toBeDefined();
    expect(toast).not.toHaveBeenCalled();
  });
});
