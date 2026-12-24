import { ORPCError } from "@orpc/client";
import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { View } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalibrationOffer } from "~/features/calibration/domain/calibration-offer";
import type { Device } from "~/shared/types/device";

import type {
  CalibrationDefinitionSummary,
  CalibrationDefinitionVersion,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import { CalibrateSensorSheet } from "./calibrate-sensor-sheet";
import type { CalibrationTarget } from "./calibrate-sensor-sheet";

const mocks = vi.hoisted(() => ({
  offer: vi.fn<(family: string, firmware: string | undefined, enabled: boolean) => unknown>(),
  push: vi.fn(),
  closeDeviceSheet: vi.fn(),
  online: { current: true },
}));

vi.mock("@gorhom/bottom-sheet", () => ({
  BottomSheetModal: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
  BottomSheetView: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ brand: "#0a0", inactive: "#999", card: "#fff" }),
}));
vi.mock("~/shared/ui/hooks/use-bottom-sheet-controller", () => ({
  useBottomSheetController: () => ({ sheetRef: { current: null }, renderBackdrop: () => null }),
}));
vi.mock("~/shared/ui/hooks/use-is-online", () => ({
  useIsOnline: () => ({ data: mocks.online.current }),
}));
vi.mock("~/features/connection/stores/use-device-sheet-store", () => {
  const state = { close: () => mocks.closeDeviceSheet() };
  return { useDeviceSheetStore: (select: (s: typeof state) => unknown) => select(state) };
});
vi.mock("~/features/calibration/hooks/use-calibration-offer", () => ({
  useCalibrationOffer: (family: string, firmware: string | undefined, enabled: boolean) =>
    mocks.offer(family, firmware, enabled),
}));
vi.mock("~/features/calibration/hooks/use-refusal-sentence", () => ({
  useRefusalSentence: () => (refusal: { kind: string }) => `refusal ${refusal.kind}`,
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

const TARGET: CalibrationTarget = {
  device: USB_MINIPAR,
  sensor: SENSOR,
  family: "minipar",
  identity: { family: "minipar", firmwareVersion: "1.4.0", raw: {} },
};

function definition(id: string, name: string): CalibrationDefinitionSummary {
  return {
    id,
    family: "minipar",
    name,
    description: null,
    version: 3,
    organizationId: null,
    visibility: "public",
    createdBy: SENSOR.createdBy,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    isDraft: false,
    releasedAt: "2026-12-01T00:00:00.000Z",
    releasedBy: SENSOR.createdBy,
    latestReleasedVersion: 3,
  };
}

const MANUAL = definition("manual", "MiniPAR PAR calibration, manual bench");
const SPECTRAL = definition("spectral", "MiniPAR spectral PAR calibration, manual bench");
const AUTOMATED = definition("automated", "MiniPAR PAR calibration, automated bench");

const MANUAL_V3: CalibrationDefinitionVersion = {
  id: "manual-v3",
  definitionId: MANUAL.id,
  version: 3,
  captureProcedure: { instruments: [{ role: "dut" }], steps: [] },
  script: "",
  outputSchema: { blocks: {} },
  minFirmwareVersion: null,
  maxFirmwareVersion: null,
  createdBy: SENSOR.createdBy,
  createdAt: "2026-12-01T00:00:00.000Z",
};

function offering(patch: Partial<CalibrationOffer>) {
  const offer: CalibrationOffer = {
    offered: [],
    refused: [],
    benchOnly: [],
    isSettled: true,
    ...patch,
  };
  mocks.offer.mockReturnValue({ offer, error: null });
}

function renderSheet(target: CalibrationTarget | null = TARGET) {
  const onClose = vi.fn();
  render(<CalibrateSensorSheet target={target} title="Bench MiniPAR" onClose={onClose} />);
  return { onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.online.current = true;
  offering({});
});

describe("CalibrateSensorSheet", () => {
  it("asks for the calibrations that fit the firmware the sensor reported", () => {
    renderSheet();

    expect(mocks.offer).toHaveBeenCalledWith("minipar", "1.4.0", true);
  });

  it("opens the run screen for the picked calibration, leaving both sheets", () => {
    offering({ offered: [{ definition: MANUAL, version: MANUAL_V3 }] });
    const { onClose } = renderSheet();

    expect(screen.getByText('sheet.version {"version":3}')).toBeTruthy();
    fireEvent.press(screen.getByText(MANUAL.name));

    expect(onClose).toHaveBeenCalled();
    expect(mocks.closeDeviceSheet).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/calibration/run",
      params: { connectionId: USB_MINIPAR.id, deviceId: SENSOR.id, definitionId: MANUAL.id },
    });
  });

  it("lists a calibration refused for this sensor with the refusal's sentence, and opens nothing for it", () => {
    offering({
      refused: [{ definition: SPECTRAL, error: new TypeError("Network request failed") }],
    });
    renderSheet();

    expect(screen.getByText("sheet.refusedHeading")).toBeTruthy();
    expect(screen.getByText("refusal unreachable")).toBeTruthy();
    fireEvent.press(screen.getByText(SPECTRAL.name));

    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("leaves a calibration that drives a bench instrument to the web bench, and says so", () => {
    offering({ offered: [{ definition: MANUAL, version: MANUAL_V3 }], benchOnly: [AUTOMATED] });
    renderSheet();

    expect(screen.getByText("sheet.benchOnly")).toBeTruthy();
    expect(screen.queryByText(AUTOMATED.name)).toBeNull();
  });

  it("says when no calibration is released for the sensor", () => {
    renderSheet();

    expect(screen.getByText("sheet.none")).toBeTruthy();
  });

  it("explains offline before any run starts, and asks for nothing", () => {
    mocks.online.current = false;
    renderSheet();

    expect(screen.getByText("action.offline")).toBeTruthy();
    expect(mocks.offer).toHaveBeenCalledWith("minipar", "1.4.0", false);
  });

  it("says calibration is not switched on when openJII refuses to list calibrations", () => {
    const refused = Object.assign(
      new ORPCError("FORBIDDEN", { message: "Calibration is currently disabled" }),
      { status: 403 },
    );
    mocks.offer.mockReturnValue({
      offer: { offered: [], refused: [], benchOnly: [], isSettled: false },
      error: refused,
    });
    renderSheet();

    expect(screen.getByText("sheet.switchedOff")).toBeTruthy();
  });

  it("says the list could not be loaded when openJII did not answer", () => {
    mocks.offer.mockReturnValue({
      offer: { offered: [], refused: [], benchOnly: [], isSettled: false },
      error: new TypeError("Network request failed"),
    });
    renderSheet();

    expect(screen.getByText("sheet.loadFailed")).toBeTruthy();
  });

  it("opens the sensor's calibration history", () => {
    renderSheet();

    fireEvent.press(screen.getByText("sheet.history"));

    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/calibration/history/[deviceId]",
      params: { deviceId: SENSOR.id },
    });
  });
});
