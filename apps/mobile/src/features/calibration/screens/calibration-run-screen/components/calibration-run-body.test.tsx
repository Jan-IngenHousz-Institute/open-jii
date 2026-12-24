import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalibrationRunTarget } from "~/features/calibration/hooks/use-calibration-run";

import type { CommandResult } from "@repo/iot";

import { CalibrationRunBody } from "./calibration-run-body";

const mocks = vi.hoisted(() => ({
  back: vi.fn(),
  createRun: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("~/shared/api/orpc", () => {
  const mutation = (call: () => Promise<unknown>) => ({
    mutationOptions: (options: Record<string, unknown>) => ({ mutationFn: call, ...options }),
  });
  return {
    orpc: {
      iot: {
        key: () => ["iot"],
        createCalibrationRun: mutation(() => mocks.createRun()),
        approveCalibrationRun: mutation(() => Promise.reject(new Error("unused"))),
        rejectCalibrationRun: mutation(() => Promise.reject(new Error("unused"))),
        reportDeviceCalibrationWrite: mutation(() => Promise.reject(new Error("unused"))),
        getActiveDeviceCalibration: {
          queryOptions: () => ({ queryKey: ["active"], queryFn: () => Promise.resolve(null) }),
        },
      },
    },
  };
});
vi.mock("~/features/connection/services/device-connection-manager/device-queries", () => ({
  getConnectedDevices: () => Promise.resolve([{ id: "usb-ambit" }]),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ back: mocks.back }),
  useFocusEffect: vi.fn(),
}));
vi.mock("expo-keep-awake", () => ({ useKeepAwake: vi.fn() }));
vi.mock("expo-localization", () => ({ useLocales: () => [{ decimalSeparator: "." }] }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("~/features/calibration/hooks/use-refusal-sentence", () => ({
  useRefusalSentence: () => (refusal: { kind: string }) => `refusal ${refusal.kind}`,
}));
vi.mock("~/shared/ui/hooks/use-is-online", () => ({ useIsOnline: () => ({ data: true }) }));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ brand: "#0a0", onSurface: "#000" }),
}));

const LIGHT = 'run.mayStillBeOn {"name":"Bench Ambit"}';
const execute = vi.fn<() => Promise<CommandResult>>();

const TARGET: CalibrationRunTarget = {
  device: { type: "usb", id: "usb-ambit", name: "Ambit" },
  executor: {
    execute: vi.fn(),
    cancel: vi.fn(),
    getIdentity: vi.fn(),
    readSerialOverInfo: vi.fn(),
    onProgress: vi.fn(),
    calibrationDriver: () =>
      Promise.resolve({
        family: "ambit",
        initialize: vi.fn(),
        execute: <T,>() =>
          execute().then((result): CommandResult<T> => ({ ...result, data: undefined })),
        destroy: vi.fn(),
      }),
    destroy: vi.fn(),
  },
  identity: { family: "ambit", raw: {} },
  sensor: {
    id: "11111111-1111-4111-8111-111111111111",
    thingName: "ambit_a4cf126b3e01",
    thingArn: null,
    serialNumber: "A4:CF:12:6B:3E:01",
    name: "Bench Ambit",
    deviceType: "ambit",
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
  },
  family: "ambit",
  definitionId: "55555555-5555-4555-8555-555555555555",
  version: {
    id: "66666666-6666-4666-8666-666666666666",
    definitionId: "55555555-5555-4555-8555-555555555555",
    version: 1,
    captureProcedure: {
      instruments: [{ role: "dut" }],
      steps: [
        { kind: "set", instrument: "dut", set: "led_setting", value: 200 },
        { kind: "operator", prompt: "Hold the sensor to the target" },
      ],
    },
    script: "",
    outputSchema: { blocks: {} },
    minFirmwareVersion: null,
    maxFirmwareVersion: null,
    createdBy: "22222222-2222-4222-8222-222222222222",
    createdAt: "2026-12-01T00:00:00.000Z",
  },
  reportedSerial: "A4:CF:12:6B:3E:01",
};

async function startLit() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CalibrationRunBody target={TARGET} definitionName="Ambit LED" />
    </QueryClientProvider>,
  );
  fireEvent.press(screen.getByText("run.start"));
  await screen.findByText("Hold the sensor to the target");
}

beforeEach(() => {
  vi.clearAllMocks();
  execute.mockResolvedValue({ success: true });
  mocks.createRun.mockRejectedValue(new TypeError("Network request failed"));
});

describe("CalibrationRunBody", () => {
  it("names a light that could not be switched off where a stopped run ends", async () => {
    await startLit();
    expect(screen.queryByText(LIGHT)).toBeNull();

    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    fireEvent.press(screen.getByText("run.stop"));

    expect(await screen.findByText("end.cancelled")).toBeTruthy();
    expect(screen.getByText(LIGHT)).toBeTruthy();
  });

  it("names it after a run that read everything too", async () => {
    await startLit();

    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    fireEvent.press(screen.getByText("prompt.continue"));

    expect(await screen.findByText("end.unsubmitted")).toBeTruthy();
    expect(screen.getByText(LIGHT)).toBeTruthy();
  });

  it("names nothing once the light is switched off", async () => {
    await startLit();

    fireEvent.press(screen.getByText("run.stop"));

    expect(await screen.findByText("end.cancelled")).toBeTruthy();
    expect(screen.queryByText(LIGHT)).toBeNull();
  });

  it("stays at the end of a run closed with its light left on, and closes from there", async () => {
    await startLit();

    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    fireEvent.press(screen.getByLabelText("run.close"));

    expect(await screen.findByText("end.cancelled")).toBeTruthy();
    expect(screen.getByText(LIGHT)).toBeTruthy();
    expect(mocks.back).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText("run.close"));
    await waitFor(() => expect(mocks.back).toHaveBeenCalledTimes(1));
  });

  it("goes back from a run closed with its light switched off", async () => {
    await startLit();

    fireEvent.press(screen.getByLabelText("run.close"));

    await waitFor(() => expect(mocks.back).toHaveBeenCalledTimes(1));
    await act(() => Promise.resolve());
    expect(screen.queryByText(LIGHT)).toBeNull();
  });
});
