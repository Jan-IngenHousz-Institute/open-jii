import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { TouchableOpacity } from "react-native";
import { describe, expect, it, vi } from "vitest";
import type { WriteObstacle } from "~/features/calibration/domain/calibration-session";
import { Button } from "~/shared/ui/Button";

import type { DeviceCalibration } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import { CalibrationWriteConfirm } from "./calibration-write-confirm";

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));

const openDeviceSheet = vi.hoisted(() => vi.fn());

vi.mock("~/features/connection/stores/use-device-sheet-store", () => ({
  useDeviceSheetStore: (select: (s: { open: () => void }) => unknown) =>
    select({ open: openDeviceSheet }),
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

const CALIBRATION: DeviceCalibration = {
  id: "77777777-7777-4777-8777-777777777777",
  deviceId: SENSOR.id,
  runId: "44444444-4444-4444-8444-444444444444",
  blocks: { par: { coefficients: { slope: 0.96, intercept: -1.08 } } },
  approvedBy: SENSOR.createdBy,
  validFrom: "2026-12-01T00:00:00.000Z",
  supersededAt: null,
  blockSupersededAt: { par: null },
  writtenToDeviceAt: null,
  writtenSerial: null,
  writeResults: null,
  writes: [],
  blockWrittenAt: { par: null },
  verification: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function renderConfirm(
  reportedSerial: string | undefined,
  isConnected = true,
  calibration: DeviceCalibration = CALIBRATION,
  sensor: IotDevice = SENSOR,
  obstacle: WriteObstacle | null = null,
) {
  const onWrite = vi.fn();
  const onNotNow = vi.fn();
  render(
    <CalibrationWriteConfirm
      calibration={calibration}
      sensor={sensor}
      family="minipar"
      reportedSerial={reportedSerial}
      isConnected={isConnected}
      obstacle={obstacle}
      onWrite={onWrite}
      onNotNow={onNotNow}
    />,
  );
  return { onWrite, onNotNow };
}

// A press still fires on a disabled touchable under this harness, so read the prop it was handed.
function isWriteDisabled() {
  const write = screen
    .UNSAFE_getAllByType(Button)
    .find((node) => node.props.title === "confirm.write");
  return write?.findByType(TouchableOpacity).props.disabled;
}

describe("CalibrationWriteConfirm", () => {
  it("names the sensor and its registered serial, and writes once the operator confirms", () => {
    const { onWrite } = renderConfirm("a4:cf:12:6b:3e:01");

    expect(screen.getByText('confirm.title {"name":"Bench MiniPAR"}')).toBeTruthy();
    expect(screen.getByText('confirm.registeredAs {"serial":"A4:CF:12:6B:3E:01"}')).toBeTruthy();
    expect(screen.getByText('confirm.reports {"serial":"a4:cf:12:6b:3e:01"}')).toBeTruthy();

    expect(isWriteDisabled()).toBe(false);
    fireEvent.press(screen.getByText("confirm.write"));

    expect(onWrite).toHaveBeenCalledWith(CALIBRATION);
  });

  it("names the blocks a later approval replaced, and writes the rest", () => {
    renderConfirm("a4:cf:12:6b:3e:01", true, {
      ...CALIBRATION,
      blocks: { ...CALIBRATION.blocks, led: { coefficients: { gain: 0.8 } } },
      blockSupersededAt: { par: null, led: "2026-12-02T00:00:00.000Z" },
    });

    expect(screen.getByText('confirm.replaced {"count":1,"blocks":"led"}')).toBeTruthy();
    expect(isWriteDisabled()).toBe(false);
  });

  it("offers no write once the only block the phone could write was replaced", () => {
    renderConfirm("a4:cf:12:6b:3e:01", true, {
      ...CALIBRATION,
      blocks: { ...CALIBRATION.blocks, led: { coefficients: { gain: 0.8 } } },
      blockSupersededAt: { par: "2026-12-02T00:00:00.000Z", led: null },
    });

    expect(screen.getByText("confirm.recordOnly")).toBeTruthy();
    expect(screen.queryByText("confirm.write")).toBeNull();
  });

  it("refuses to write to a connected sensor that reports another serial, and says which", () => {
    renderConfirm("a4:cf:12:6b:3e:99");

    expect(
      screen.getByText(
        'confirm.mismatch {"reported":"a4:cf:12:6b:3e:99","registered":"A4:CF:12:6B:3E:01"}',
      ),
    ).toBeTruthy();

    expect(isWriteDisabled()).toBe(true);
  });

  it("writes nothing once the sensor is disconnected, and opens Devices to reconnect it", () => {
    renderConfirm("a4:cf:12:6b:3e:01", false);

    expect(screen.getByText("run.sensorGone")).toBeTruthy();
    expect(screen.queryByText('confirm.reports {"serial":"a4:cf:12:6b:3e:01"}')).toBeNull();
    expect(isWriteDisabled()).toBe(true);

    fireEvent.press(screen.getByText("confirm.openDevices"));

    expect(openDeviceSheet).toHaveBeenCalled();
  });

  it("says why the write did not start, and still offers it", () => {
    renderConfirm("a4:cf:12:6b:3e:01", true, CALIBRATION, SENSOR, {
      kind: "failed",
      message: "Port is busy",
    });

    expect(screen.getByText('confirm.notStarted {"message":"Port is busy"}')).toBeTruthy();
    expect(isWriteDisabled()).toBe(false);
  });

  it("says the sensor was not connected when that kept the write from starting", () => {
    renderConfirm("a4:cf:12:6b:3e:01", false, CALIBRATION, SENSOR, { kind: "disconnected" });

    expect(screen.getByText("confirm.notStartedDisconnected")).toBeTruthy();
    expect(screen.getByText("confirm.openDevices")).toBeTruthy();
  });

  it("says it cannot check a sensor that named no serial, and leaves the write to the operator", () => {
    renderConfirm(undefined);

    expect(screen.getByText("confirm.unnamed")).toBeTruthy();
    expect(isWriteDisabled()).toBe(false);
  });

  it("says it cannot check a MiniPAR registered under a typed serial, and leaves the write to the operator", () => {
    renderConfirm("A4:CF:12:6B:3E:01", true, CALIBRATION, { ...SENSOR, serialNumber: "MP-0042" });

    expect(screen.getByText('confirm.registeredAs {"serial":"MP-0042"}')).toBeTruthy();
    expect(screen.getByText(/^confirm\.uncomparable/)).toBeTruthy();
    expect(isWriteDisabled()).toBe(false);
  });

  it("offers no write, and says the calibration is on record only, when no writer covers its blocks", () => {
    const { onNotNow } = renderConfirm("a4:cf:12:6b:3e:01", true, {
      ...CALIBRATION,
      blocks: { led: { coefficients: { gain: 1.2 } } },
    });

    expect(screen.getByText("confirm.recordOnly")).toBeTruthy();
    expect(screen.queryByText("confirm.write")).toBeNull();
    fireEvent.press(screen.getByText("confirm.done"));

    expect(onNotNow).toHaveBeenCalled();
  });

  it("leaves the calibration on record unwritten when the operator says not now", () => {
    const { onWrite, onNotNow } = renderConfirm("a4:cf:12:6b:3e:01");

    fireEvent.press(screen.getByText("confirm.notNow"));

    expect(onNotNow).toHaveBeenCalled();
    expect(onWrite).not.toHaveBeenCalled();
  });
});
