import { QueryClient, QueryClientProvider, skipToken } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SensorRegistration } from "~/features/connection/domain/sensor-registration";
import type { Device } from "~/shared/types/device";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type { DeviceIdentity } from "@repo/iot";

import { useCalibrateGate } from "./use-calibrate-gate";

const mocks = vi.hoisted(() => ({
  detail: vi.fn<(input: { deviceId: string }) => Promise<unknown>>(),
  online: { current: true },
}));

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      getIotDevice: {
        queryOptions: ({
          input,
          ...options
        }: { input: { deviceId: string } | typeof skipToken } & Record<string, unknown>) => ({
          ...options,
          queryKey: ["getIotDevice", input === skipToken ? "skip" : input],
          queryFn: input === skipToken ? skipToken : () => mocks.detail(input),
        }),
      },
    },
  },
}));
vi.mock("~/shared/ui/hooks/use-is-online", () => ({
  useIsOnline: () => ({ data: mocks.online.current }),
}));
vi.mock("~/features/connection/services/device-connection-manager/device-connection", () => ({
  calibratesOver: (device: Device) => device.type !== "mock-device",
}));

const SENSOR: IotDevice = {
  id: "11111111-1111-4111-8111-111111111111",
  thingName: "minipar_a4cf126b3e01",
  thingArn: null,
  serialNumber: "A4:CF:12:6B:3E:01",
  name: "Bench MiniPAR",
  deviceType: "minipar",
  status: "registered",
  certificateId: null,
  certificateArn: null,
  createdBy: "22222222-2222-4222-8222-222222222222",
  organizationId: "33333333-3333-4333-8333-333333333333",
  visibility: "private",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const USB_MINIPAR: Device = { type: "usb", id: "usb-minipar", name: "MiniPAR" };
const IDENTITY: DeviceIdentity = { family: "minipar", deviceId: SENSOR.serialNumber, raw: {} };
const REGISTERED: SensorRegistration = {
  kind: "registered",
  key: { kind: "serial", family: "minipar", serial: SENSOR.serialNumber },
  device: SENSOR,
};

function renderGate() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useCalibrateGate(USB_MINIPAR, IDENTITY, REGISTERED), { wrapper });
}

function detailWith(canManage: boolean) {
  return {
    ...SENSOR,
    capabilities: {
      canContribute: false,
      canUpdate: canManage,
      canManage,
      canShare: canManage,
      canLeave: false,
      canTransfer: false,
    },
  };
}

beforeEach(() => {
  mocks.detail.mockReset();
  mocks.online.current = true;
});

describe("useCalibrateGate", () => {
  it("opens Calibrate once the device's detail says the operator has Can edit on it", async () => {
    mocks.detail.mockResolvedValue(detailWith(true));
    const { result } = renderGate();

    expect(result.current).toEqual({ kind: "checkingAccess" });
    await waitFor(() => expect(result.current).toEqual({ kind: "open", device: SENSOR }));
    expect(mocks.detail).toHaveBeenCalledWith({ deviceId: SENSOR.id });
  });

  it("says who can give Can edit to an operator who only has Can view", async () => {
    mocks.detail.mockResolvedValue(detailWith(false));
    const { result } = renderGate();

    await waitFor(() => expect(result.current).toEqual({ kind: "noEditAccess" }));
  });

  it("asks nothing offline, and explains that before any run starts", () => {
    mocks.online.current = false;
    const { result } = renderGate();

    expect(result.current).toEqual({ kind: "offline" });
    expect(mocks.detail).not.toHaveBeenCalled();
  });
});
