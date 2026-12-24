import { describe, expect, it } from "vitest";
import type { SensorRegistration } from "~/features/connection/domain/sensor-registration";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import { calibrateGate } from "./calibrate-gate";
import type { CalibrateGateInput } from "./calibrate-gate";

const DEVICE: IotDevice = {
  id: "11111111-1111-4111-8111-111111111111",
  thingName: "minipar_a4cf126b3e01",
  thingArn: null,
  serialNumber: "A4:CF:12:6B:3E:01",
  name: "MiniPAR 01",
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

const REGISTERED: SensorRegistration = {
  kind: "registered",
  key: { kind: "serial", family: "minipar", serial: DEVICE.serialNumber },
  device: DEVICE,
};

function mayBe(chosen: IotDevice | null): SensorRegistration {
  return {
    kind: "mayBeRegistered",
    key: { kind: "serial", family: "minipar", serial: "A4:CF:12:00:00:07" },
    candidates: [DEVICE],
    chosen,
  };
}

function gate(patch: Partial<CalibrateGateInput> = {}) {
  return calibrateGate({
    isSensor: true,
    registration: REGISTERED,
    isOnline: true,
    calibratesOverTransport: true,
    canManage: true,
    isBenchReference: false,
    isCalibrationOn: true,
    hasCheckFailed: false,
    isBeingWritten: false,
    isRunOpen: false,
    ...patch,
  });
}

describe("calibrateGate", () => {
  it("opens Calibrate for a registered sensor the operator can edit", () => {
    expect(gate()).toEqual({ kind: "open", device: DEVICE });
  });

  it("explains that Can edit is needed when the operator only views the device", () => {
    expect(gate({ canManage: false })).toEqual({ kind: "noEditAccess" });
  });

  it("refuses a sensor marked as a bench reference by name, whoever holds the phone", () => {
    const refused = { kind: "benchReference", deviceSerial: DEVICE.serialNumber };
    expect(gate({ isBenchReference: true })).toEqual(refused);
    expect(gate({ isBenchReference: true, canManage: false })).toEqual(refused);
  });

  it("says nothing until the device's detail has said what the operator may do", () => {
    expect(gate({ canManage: undefined })).toEqual({ kind: "checkingAccess" });
  });

  it("explains offline on any sensor, before the phone could know it is registered", () => {
    expect(gate({ isOnline: false, registration: { kind: "unknown" } })).toEqual({
      kind: "offline",
    });
  });

  it("never calibrates over a simulated transport", () => {
    expect(gate({ calibratesOverTransport: false })).toEqual({ kind: "simulated" });
  });

  it("asks for Bluetooth when the four bytes fit several MultispeQs", () => {
    const registration: SensorRegistration = {
      kind: "registered",
      key: { kind: "addressPart", family: "multispeq", addressPart: "a0b1c2d3" },
      device: null,
    };
    expect(gate({ registration })).toEqual({ kind: "ambiguous" });
  });

  it("says nothing of calibration to an account a calibration route refused, whatever else holds", () => {
    expect(gate({ isCalibrationOn: false })).toEqual({ kind: "hidden" });
    expect(gate({ isCalibrationOn: false, isOnline: false })).toEqual({ kind: "hidden" });
    expect(gate({ isCalibrationOn: false, calibratesOverTransport: false })).toEqual({
      kind: "hidden",
    });
  });

  it("says nothing until a calibration route has answered", () => {
    expect(gate({ isCalibrationOn: undefined })).toEqual({ kind: "checkingAccess" });
    expect(gate({ isCalibrationOn: undefined, isOnline: false })).toEqual({
      kind: "checkingAccess",
    });
  });

  it("says a check failed on a registered sensor, once there is a connection to try again over", () => {
    const failed = { hasCheckFailed: true, canManage: undefined };
    expect(gate(failed)).toEqual({ kind: "checkFailed" });
    expect(gate({ ...failed, isCalibrationOn: undefined })).toEqual({ kind: "checkFailed" });
    expect(gate({ ...failed, isOnline: false })).toEqual({ kind: "offline" });
    expect(gate({ ...failed, isCalibrationOn: undefined, isOnline: false })).toEqual({
      kind: "checkingAccess",
    });
  });

  it("says nothing of a failed check where Calibrate would not have been offered anyway", () => {
    const failed = { hasCheckFailed: true, isCalibrationOn: undefined };
    expect(gate({ ...failed, registration: mayBe(null) })).toEqual({ kind: "checkingAccess" });
    expect(gate({ ...failed, calibratesOverTransport: false })).toEqual({
      kind: "checkingAccess",
    });
    expect(gate({ hasCheckFailed: true, isCalibrationOn: false })).toEqual({ kind: "hidden" });
  });

  it("opens for the device the operator said a sensor is, once Can edit on it is known", () => {
    const registration = mayBe(DEVICE);
    expect(gate({ registration })).toEqual({ kind: "open", device: DEVICE });
    expect(gate({ registration, canManage: false })).toEqual({ kind: "noEditAccess" });
  });

  it("offers no second run while one is open, and still says first what else stands in the way", () => {
    expect(gate({ isRunOpen: true })).toEqual({ kind: "runOpen" });
    expect(gate({ isRunOpen: true, canManage: false })).toEqual({ kind: "noEditAccess" });
    expect(gate({ isRunOpen: true, registration: mayBe(null) })).toEqual({ kind: "hidden" });
  });

  it("holds a sensor that is still being written, whether or not a run is open", () => {
    expect(gate({ isBeingWritten: true })).toEqual({ kind: "beingWritten" });
    expect(gate({ isBeingWritten: true, isRunOpen: true })).toEqual({ kind: "beingWritten" });
    expect(gate({ isBeingWritten: true, canManage: false })).toEqual({ kind: "noEditAccess" });
  });

  it("offers nothing until the operator has said which device a sensor is", () => {
    expect(gate({ registration: mayBe(null) })).toEqual({ kind: "hidden" });
  });

  it("offers nothing for a sensor that is not registered, or a device that is not a sensor", () => {
    const unregistered: SensorRegistration = {
      kind: "unregistered",
      key: { kind: "serial", family: "minipar", serial: DEVICE.serialNumber },
    };
    expect(gate({ registration: unregistered })).toEqual({ kind: "hidden" });
    expect(gate({ isSensor: false })).toEqual({ kind: "hidden" });
  });
});
