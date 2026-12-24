import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider, skipToken } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOpenRunStore } from "~/features/calibration/stores/use-open-run-store";
import { useSensorWriteStore } from "~/features/calibration/stores/use-sensor-write-store";
import type { SensorRegistration } from "~/features/connection/domain/sensor-registration";
import { deferred } from "~/shared/testing/deferred";
import type { Device } from "~/shared/types/device";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type { DeviceIdentity } from "@repo/iot";

import { useCalibrateGate } from "./use-calibrate-gate";
import { useCalibrationOffer } from "./use-calibration-offer";

const mocks = vi.hoisted(() => ({
  detail: vi.fn<(input: { deviceId: string }) => Promise<unknown>>(),
  probe: vi.fn<(input: Record<string, unknown>) => Promise<unknown>>(),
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
      listCalibrationDefinitions: {
        queryOptions: ({
          input,
          ...options
        }: { input: Record<string, unknown> | typeof skipToken } & Record<string, unknown>) => ({
          ...options,
          queryKey: ["listCalibrationDefinitions", input === skipToken ? "skip" : input],
          queryFn: input === skipToken ? skipToken : () => mocks.probe(input),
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
  benchReferenceAt: null,
  benchReferenceBy: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const USB_MINIPAR: Device = { type: "usb", id: "usb-minipar", name: "MiniPAR" };
const IDENTITY: DeviceIdentity = {
  family: "minipar",
  deviceId: SENSOR.serialNumber,
  firmwareVersion: "1.4.0",
  raw: {},
};
const REGISTERED: SensorRegistration = {
  kind: "registered",
  key: { kind: "serial", family: "minipar", serial: SENSOR.serialNumber },
  device: SENSOR,
};

function renderGate(
  registration: SensorRegistration = REGISTERED,
  client = new QueryClient({ defaultOptions: queryDefaultOptions }),
) {
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useCalibrateGate(USB_MINIPAR, IDENTITY, registration), { wrapper });
}

// As the OpenAPI link decodes the calibration flag's refusal: a 403 with no reason code.
function switchedOff() {
  return Object.assign(
    new ORPCError("FORBIDDEN", { message: "Calibration is currently disabled" }),
    { status: 403 },
  );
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
  mocks.probe.mockReset();
  mocks.probe.mockResolvedValue([]);
  mocks.online.current = true;
  useOpenRunStore.setState({ runs: new Set() });
  useSensorWriteStore.setState({ writing: new Set() });
});

describe("useCalibrateGate", () => {
  it("opens Calibrate once the device's detail says the operator has Can edit on it", async () => {
    mocks.detail.mockResolvedValue(detailWith(true));
    const { result } = renderGate();

    expect(result.current.gate).toEqual({ kind: "checkingAccess" });
    await waitFor(() => expect(result.current.gate).toEqual({ kind: "open", device: SENSOR }));
    expect(mocks.detail).toHaveBeenCalledWith({ deviceId: SENSOR.id });
    expect(mocks.probe).toHaveBeenCalledWith({
      family: "minipar",
      released: "true",
      firmware: "1.4.0",
    });
  });

  // The two share one cached answer only while they ask the same question.
  it("asks what the calibrate sheet asks, so opening the sheet asks nothing again", async () => {
    const client = new QueryClient({ defaultOptions: queryDefaultOptions });
    mocks.detail.mockResolvedValue(detailWith(true));
    const { result } = renderGate(REGISTERED, client);
    await waitFor(() => expect(result.current.gate).toEqual({ kind: "open", device: SENSOR }));

    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client }, children);
    const sheet = renderHook(() => useCalibrationOffer("minipar", IDENTITY.firmwareVersion, true), {
      wrapper,
    });

    expect(sheet.result.current.offer.isSettled).toBe(true);
    expect(mocks.probe).toHaveBeenCalledTimes(1);
  });

  it("asks what the operator may do on the device they said the sensor is", async () => {
    const older: IotDevice = {
      ...SENSOR,
      id: "44444444-4444-4444-8444-444444444444",
      serialNumber: "MP-0042",
    };
    mocks.detail.mockResolvedValue(detailWith(true));
    const { result } = renderGate({
      kind: "mayBeRegistered",
      key: { kind: "serial", family: "minipar", serial: SENSOR.serialNumber },
      candidates: [older],
      chosen: older,
    });

    await waitFor(() => expect(result.current.gate).toEqual({ kind: "open", device: older }));
    expect(mocks.detail).toHaveBeenCalledWith({ deviceId: older.id });
  });

  it("offers no run over the one that is open until it closes", async () => {
    mocks.detail.mockResolvedValue(detailWith(true));
    const { open, close } = useOpenRunStore.getState();
    open("run-1");
    const { result } = renderGate();

    await waitFor(() => expect(result.current.gate).toEqual({ kind: "runOpen" }));

    act(() => close("run-1"));

    expect(result.current.gate).toEqual({ kind: "open", device: SENSOR });
  });

  it("holds only the sensor that is being written, until that write settles", async () => {
    mocks.detail.mockResolvedValue(detailWith(true));
    const { hold, release } = useSensorWriteStore.getState();
    hold(SENSOR.id);
    hold("another-sensor");
    const { result } = renderGate();

    await waitFor(() => expect(result.current.gate).toEqual({ kind: "beingWritten" }));

    act(() => release(SENSOR.id));

    expect(result.current.gate).toEqual({ kind: "open", device: SENSOR });
  });

  it("waits for a calibration route to answer before it opens Calibrate", async () => {
    mocks.detail.mockResolvedValue(detailWith(true));
    let answer: (value: unknown) => void = () => undefined;
    mocks.probe.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { result } = renderGate();

    await waitFor(() => expect(mocks.detail).toHaveBeenCalled());
    expect(result.current.gate).toEqual({ kind: "checkingAccess" });

    answer([]);
    await waitFor(() => expect(result.current.gate).toEqual({ kind: "open", device: SENSOR }));
  });

  it("never shows Calibrate to an account the calibration flag leaves out", async () => {
    mocks.detail.mockResolvedValue(detailWith(true));
    mocks.probe.mockRejectedValue(switchedOff());
    const { result } = renderGate();

    await waitFor(() => expect(result.current.gate).toEqual({ kind: "hidden" }));
  });

  it("says who can give Can edit to an operator who only has Can view", async () => {
    mocks.detail.mockResolvedValue(detailWith(false));
    const { result } = renderGate();

    await waitFor(() => expect(result.current.gate).toEqual({ kind: "noEditAccess" }));
  });

  it("refuses a sensor marked as a bench reference since the phone read its registration", async () => {
    mocks.detail.mockResolvedValue({
      ...detailWith(true),
      benchReferenceAt: "2026-12-20T00:00:00.000Z",
    });
    const { result } = renderGate();

    await waitFor(() =>
      expect(result.current.gate).toEqual({
        kind: "benchReference",
        deviceSerial: SENSOR.serialNumber,
      }),
    );
  });

  it("offers Calibrate the next time the sheet opens once Can edit was given meanwhile", async () => {
    const client = new QueryClient({ defaultOptions: queryDefaultOptions });
    mocks.detail.mockResolvedValue(detailWith(false));
    const first = renderGate(REGISTERED, client);
    await waitFor(() => expect(first.result.current.gate).toEqual({ kind: "noEditAccess" }));
    first.unmount();

    mocks.detail.mockResolvedValue(detailWith(true));
    const { result } = renderGate(REGISTERED, client);

    await waitFor(() => expect(result.current.gate).toEqual({ kind: "open", device: SENSOR }));
  });

  it("stops offering Calibrate once the account was switched off meanwhile", async () => {
    const client = new QueryClient({ defaultOptions: queryDefaultOptions });
    mocks.detail.mockResolvedValue(detailWith(true));
    const first = renderGate(REGISTERED, client);
    await waitFor(() =>
      expect(first.result.current.gate).toEqual({ kind: "open", device: SENSOR }),
    );
    first.unmount();

    mocks.probe.mockRejectedValue(switchedOff());
    const { result } = renderGate(REGISTERED, client);

    await waitFor(() => expect(result.current.gate).toEqual({ kind: "hidden" }));
  });

  it.each([
    ["device's detail", mocks.detail],
    ["calibration route", mocks.probe],
  ])("says so when the %s fails, and opens once a retry is answered", async (_name, read) => {
    mocks.detail.mockResolvedValue(detailWith(true));
    const answered = read === mocks.detail ? detailWith(true) : [];
    read.mockRejectedValueOnce(new Error("timeout"));
    const { result } = renderGate();
    await waitFor(() => expect(result.current.gate).toEqual({ kind: "checkFailed" }));

    const retried = deferred<unknown>();
    read.mockReturnValue(retried.promise);
    act(() => result.current.retryCheck());

    await waitFor(() => expect(result.current.isRetrying).toBe(true));
    expect(result.current.gate).toEqual({ kind: "checkFailed" });
    expect(mocks.detail).toHaveBeenCalledTimes(read === mocks.detail ? 2 : 1);

    retried.resolve(answered);
    await waitFor(() => expect(result.current.gate).toEqual({ kind: "open", device: SENSOR }));
  });

  it("says a retry failed as well, and can be asked again", async () => {
    mocks.detail.mockRejectedValue(new Error("timeout"));
    const { result } = renderGate();
    await waitFor(() => expect(result.current.gate).toEqual({ kind: "checkFailed" }));

    act(() => result.current.retryCheck());
    await waitFor(() => expect(mocks.detail).toHaveBeenCalledTimes(2));

    await waitFor(() => expect(result.current.isRetrying).toBe(false));
    expect(result.current.gate).toEqual({ kind: "checkFailed" });
  });

  it("takes a refusal of the device for an operator without Can edit", async () => {
    mocks.detail.mockRejectedValue(switchedOff());
    const { result } = renderGate();

    await waitFor(() => expect(result.current.gate).toEqual({ kind: "noEditAccess" }));
  });

  it("asks nothing offline, and says nothing before calibration has answered once", () => {
    mocks.online.current = false;
    const { result } = renderGate();

    expect(result.current.gate).toEqual({ kind: "checkingAccess" });
    expect(mocks.detail).not.toHaveBeenCalled();
    expect(mocks.probe).not.toHaveBeenCalled();
  });

  it("explains offline before any run starts once calibration has answered", async () => {
    mocks.detail.mockResolvedValue(detailWith(true));
    const view = renderGate();
    await waitFor(() => expect(view.result.current.gate).toEqual({ kind: "open", device: SENSOR }));

    mocks.online.current = false;
    view.rerender();

    expect(view.result.current.gate).toEqual({ kind: "offline" });
  });
});
