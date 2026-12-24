import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { Text } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalibrateGate } from "~/features/calibration/domain/calibrate-gate";
import type { SensorRegistration } from "~/features/connection/domain/sensor-registration";
import type { Device } from "~/shared/types/device";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import type { CalibrationTarget } from "./calibrate-sensor-sheet";
import { SensorCalibrationAction } from "./sensor-calibration-action";

const mocks = vi.hoisted(() => {
  const gate: { current: CalibrateGate } = { current: { kind: "hidden" } };
  const registration: { current: SensorRegistration | null } = { current: null };
  return { gate, registration, retryCheck: vi.fn() };
});

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { deviceSerial?: string }) =>
      values?.deviceSerial === undefined ? key : `${key}:${values.deviceSerial}`,
  }),
}));
vi.mock("~/features/connection/hooks/use-sensor-registration", () => ({
  useSensorRegistration: () => ({ registration: mocks.registration.current }),
}));
vi.mock("~/features/calibration/hooks/use-calibrate-gate", () => ({
  useCalibrateGate: () => ({
    gate: mocks.gate.current,
    isRetrying: false,
    retryCheck: mocks.retryCheck,
  }),
}));
vi.mock("./calibrate-sensor-sheet", () => ({
  CalibrateSensorSheet: ({ target }: { target: CalibrationTarget | null }) =>
    target === null ? null : <Text>{`calibrating ${target.sensor.name} as ${target.family}`}</Text>,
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

const REGISTERED: SensorRegistration = {
  kind: "registered",
  key: { kind: "serial", family: "minipar", serial: SENSOR.serialNumber },
  device: SENSOR,
};

const EXPLAINED: CalibrateGate[] = [
  { kind: "offline" },
  { kind: "simulated" },
  { kind: "ambiguous" },
  { kind: "runOpen" },
  { kind: "beingWritten" },
];
const SILENT: CalibrateGate[] = [{ kind: "hidden" }, { kind: "checkingAccess" }];

function renderAction(gate: CalibrateGate, registration: SensorRegistration = REGISTERED) {
  mocks.gate.current = gate;
  mocks.registration.current = registration;
  render(
    <SensorCalibrationAction
      device={USB_MINIPAR}
      identity={{ family: "minipar", deviceId: SENSOR.serialNumber, raw: {} }}
      title="Bench MiniPAR"
    />,
  );
}

beforeEach(() => {
  mocks.gate.current = { kind: "hidden" };
});

describe("SensorCalibrationAction", () => {
  it("offers Calibrate to an operator with Can edit, and opens the sheet for the registered device", () => {
    renderAction({ kind: "open", device: SENSOR });

    fireEvent.press(screen.getByText("action.calibrate"));

    expect(screen.getByText("calibrating Bench MiniPAR as minipar")).toBeTruthy();
  });

  it("opens the sheet for the older device the operator said the sensor is", () => {
    const older: IotDevice = { ...SENSOR, name: "Old MiniPAR", serialNumber: "MP-0042" };
    renderAction(
      { kind: "open", device: older },
      {
        kind: "mayBeRegistered",
        key: { kind: "serial", family: "minipar", serial: SENSOR.serialNumber },
        candidates: [older],
        chosen: older,
      },
    );

    fireEvent.press(screen.getByText("action.calibrate"));

    expect(screen.getByText("calibrating Old MiniPAR as minipar")).toBeTruthy();
  });

  it("says who can give Can edit, instead of offering Calibrate, to an operator without it", () => {
    renderAction({ kind: "noEditAccess" });

    expect(screen.getByText("action.noEditAccess")).toBeTruthy();
    expect(screen.queryByText("action.calibrate")).toBeNull();
  });

  it("names a bench reference, instead of offering Calibrate", () => {
    renderAction({ kind: "benchReference", deviceSerial: SENSOR.serialNumber });

    expect(screen.getByText(`refusal.BENCH_REFERENCE:${SENSOR.serialNumber}`)).toBeTruthy();
    expect(screen.queryByText("action.calibrate")).toBeNull();
  });

  it.each(EXPLAINED)(
    "explains why a $kind sensor cannot be calibrated before any run starts",
    (gate) => {
      renderAction(gate);

      expect(screen.getByText(`action.${gate.kind}`)).toBeTruthy();
      expect(screen.queryByText("action.calibrate")).toBeNull();
    },
  );

  it("says the check failed, and tries it again when asked", () => {
    renderAction({ kind: "checkFailed" });
    expect(screen.getByText("calibration:action.checkFailed")).toBeTruthy();
    expect(screen.queryByText("action.calibrate")).toBeNull();

    fireEvent.press(screen.getByText("common:retry"));

    expect(mocks.retryCheck).toHaveBeenCalledTimes(1);
  });

  it.each(SILENT)("shows nothing while the gate is $kind", (gate) => {
    renderAction(gate);

    expect(screen.toJSON()).toBeNull();
  });
});
