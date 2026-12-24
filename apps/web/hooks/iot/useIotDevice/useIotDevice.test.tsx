import { orpc } from "@/lib/orpc";
import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { describe, it, expect } from "vitest";
import { FRESH_FOR_MS } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";

import { iotDeviceQuery } from "./iot-device-query";
import { useIotDevice } from "./useIotDevice";

describe("useIotDevice", () => {
  it("fetches a single device by id", async () => {
    const spy = server.mount(contract.iot.getIotDevice, {
      body: createIotDevice({ id: "dev-1" }),
    });

    const { result } = renderHook(() => useIotDevice("dev-1"));

    await waitFor(() => {
      expect(result.current.data?.id).toBe("dev-1");
    });
    expect(spy.params.deviceId).toBe("dev-1");
  });

  it("shows a device read a moment ago for as long as the site keeps it fresh", async () => {
    const spy = server.mount(contract.iot.getIotDevice, {
      body: createIotDevice({ id: "dev-1" }),
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { staleTime: FRESH_FOR_MS } },
    });
    await queryClient.prefetchQuery(iotDeviceQuery(orpc, "dev-1"));

    const fresh = renderHook(() => useIotDevice("dev-1"), { queryClient });

    expect(fresh.result.current.data?.id).toBe("dev-1");
    expect(fresh.result.current.fetchStatus).toBe("idle");
    expect(spy.callCount).toBe(1);

    renderHook(() => useIotDevice("dev-1", { staleTime: 0 }), { queryClient });

    await waitFor(() => {
      expect(spy.callCount).toBe(2);
    });
  });

  it("asks for nothing while no device is known", () => {
    const spy = server.mount(contract.iot.getIotDevice, { body: createIotDevice() });

    const { result } = renderHook(() => useIotDevice(null));

    expect(result.current.fetchStatus).toBe("idle");
    expect(spy.called).toBe(false);
  });

  it("surfaces a not-found error", async () => {
    server.mount(contract.iot.getIotDevice, { status: 404 });

    const { result } = renderHook(() => useIotDevice("missing"));

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
