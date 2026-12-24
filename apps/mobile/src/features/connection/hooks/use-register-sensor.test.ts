import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RegisterIotDeviceBody } from "@repo/api/domains/iot/iot.schema";

import { useRegisterSensor } from "./use-register-sensor";

const mocks = vi.hoisted(() => ({
  register: vi.fn<(body: RegisterIotDeviceBody) => Promise<unknown>>(),
  toastSuccess: vi.fn(),
}));

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      lookupIotDevice: { key: () => ["lookupIotDevice"] },
      registerIotDevice: {
        mutationOptions: (options: Record<string, unknown>) => ({
          mutationFn: (body: RegisterIotDeviceBody) => mocks.register(body),
          ...options,
        }),
      },
    },
  },
}));
vi.mock("sonner-native", () => ({
  toast: { success: (...args: unknown[]) => mocks.toastSuccess(...args) },
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));

const BODY: RegisterIotDeviceBody = {
  deviceType: "multispeq",
  serialNumber: "A0:B1:C2:D3:E4:F5",
  name: "Plot 4",
};

let queryClient: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client: queryClient }, children);
}

// As the OpenAPI link decodes it: the HTTP status rides beside the oRPC error.
function refusedWith(code: string, details: Record<string, unknown>) {
  const error = new ORPCError("CONFLICT", {
    message: "A device with this serial number is registered to another organization.",
    data: { code, details },
  });
  return Object.assign(error, { status: 409 });
}

beforeEach(() => {
  mocks.register.mockReset();
  mocks.toastSuccess.mockReset();
  queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
});

describe("useRegisterSensor", () => {
  it("registers, thanks by name and tells its caller", async () => {
    mocks.register.mockResolvedValue({ ...BODY, id: "device-1" });
    const onRegistered = vi.fn();
    const { result } = renderHook(() => useRegisterSensor(), { wrapper });

    act(() => result.current.register(BODY, onRegistered));

    await waitFor(() => expect(onRegistered).toHaveBeenCalled());
    expect(mocks.register).toHaveBeenCalledWith(BODY);
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'connection:registerSensor.registered {"name":"Plot 4"}',
    );
    expect(result.current.refusal).toBeNull();
  });

  it("turns a sensor in another organization into the phone's own sentence, naming nobody", async () => {
    mocks.register.mockRejectedValue(
      refusedWith("SERIAL_IN_OTHER_ORGANIZATION", { serialNumber: "A0:B1:C2:D3:E4:F5" }),
    );
    const { result } = renderHook(() => useRegisterSensor(), { wrapper });

    act(() => result.current.register(BODY, vi.fn()));

    await waitFor(() =>
      expect(result.current.refusal).toBe(
        'connection:registerSensor.refusal.SERIAL_IN_OTHER_ORGANIZATION {"serialNumber":"A0:B1:C2:D3:E4:F5"}',
      ),
    );
  });

  it("turns a serial the chosen organization holds into its sentence", async () => {
    mocks.register.mockRejectedValue(
      refusedWith("SERIAL_ALREADY_REGISTERED", { serialNumber: "A0:B1:C2:D3:E4:F5" }),
    );
    const { result } = renderHook(() => useRegisterSensor(), { wrapper });

    act(() => result.current.register(BODY, vi.fn()));

    await waitFor(() =>
      expect(result.current.refusal).toBe(
        'connection:registerSensor.refusal.SERIAL_ALREADY_REGISTERED {"serialNumber":"A0:B1:C2:D3:E4:F5"}',
      ),
    );
  });

  it("says openJII was out of reach when no answer came, and registers nothing later", async () => {
    mocks.register.mockRejectedValue(new TypeError("Network request failed"));
    const onRegistered = vi.fn();
    const { result } = renderHook(() => useRegisterSensor(), { wrapper });

    act(() => result.current.register(BODY, onRegistered));

    await waitFor(() =>
      expect(result.current.refusal).toBe("connection:registerSensor.unreachable"),
    );
    expect(mocks.register).toHaveBeenCalledTimes(1);
    expect(onRegistered).not.toHaveBeenCalled();
  });

  it("words a refusal without a reason code itself, never in the server's English", async () => {
    mocks.register.mockRejectedValue(
      Object.assign(
        new ORPCError("BAD_REQUEST", {
          message: "Only letters, numbers, and _ . , @ / : # = [ ] - are allowed",
        }),
        { status: 400 },
      ),
    );
    const { result } = renderHook(() => useRegisterSensor(), { wrapper });

    act(() => result.current.register(BODY, vi.fn()));

    await waitFor(() => expect(result.current.refusal).toBe("connection:registerSensor.failed"));
  });
});
