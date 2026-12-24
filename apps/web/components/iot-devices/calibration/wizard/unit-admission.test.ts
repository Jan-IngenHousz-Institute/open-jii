import { createCapabilities, createIotDeviceDetail } from "@/test/factories";
import { describe, expect, it } from "vitest";

import { admitUnit, refuseWrite } from "./unit-admission";
import type { AnsweredUnit, DeviceRead } from "./unit-admission";

const SERIAL = "A4:CF:12:6B:3E:01";
const MATCHED: AnsweredUnit = { family: "minipar", identity: { kind: "match", serial: SERIAL } };
const OTHER_UNIT: AnsweredUnit = {
  family: "minipar",
  identity: { kind: "mismatch", reported: "A4:CF:12:6B:3E:02", expected: SERIAL },
};

function onRecord(overrides: Parameters<typeof createIotDeviceDetail>[0] = {}): DeviceRead {
  return { kind: "read", device: createIotDeviceDetail({ serialNumber: SERIAL, ...overrides }) };
}

const VIEWER = createCapabilities({ canManage: false });
const MARKED = "2026-12-01T09:00:00.000Z";

describe("admitUnit", () => {
  it("admits the device's own unit, for someone who may calibrate it", () => {
    expect(admitUnit("minipar", MATCHED, onRecord())).toEqual({ kind: "admitted" });
  });

  it("admits a unit read in its bootloader, which answers as no family", () => {
    const unit: AnsweredUnit = { family: undefined, identity: undefined };

    expect(admitUnit("minipar", unit, onRecord())).toEqual({ kind: "admitted" });
  });

  it("refuses another family before it holds the serial against the device", () => {
    expect(admitUnit("minipar", { ...OTHER_UNIT, family: "ambit" }, onRecord())).toEqual({
      kind: "refused",
      refusal: { kind: "wrongFamily", expected: "minipar", actual: "ambit" },
    });
  });

  it("refuses another unit of the family", () => {
    expect(admitUnit("minipar", OTHER_UNIT, onRecord())).toEqual({
      kind: "refused",
      refusal: { kind: "wrongUnit", reported: "A4:CF:12:6B:3E:02", expected: SERIAL },
    });
  });

  it("refuses a device the platform does not let the operator open", () => {
    expect(admitUnit("minipar", MATCHED, { kind: "forbidden" })).toEqual({
      kind: "refused",
      refusal: { kind: "noEditAccess" },
    });
  });

  it("refuses a bench reference, and says who may remove the mark", () => {
    const marked = onRecord({ id: "device-1", benchReferenceAt: MARKED });
    const viewed = onRecord({
      id: "device-1",
      benchReferenceAt: MARKED,
      capabilities: VIEWER,
    });
    const refusal = { kind: "benchReference", deviceId: "device-1", deviceSerial: SERIAL };

    expect(admitUnit("minipar", MATCHED, marked)).toEqual({
      kind: "refused",
      refusal: { ...refusal, mayUnmark: true },
    });
    expect(admitUnit("minipar", MATCHED, viewed)).toEqual({
      kind: "refused",
      refusal: { ...refusal, mayUnmark: false },
    });
  });

  it("refuses someone who may only view the device", () => {
    expect(admitUnit("minipar", MATCHED, onRecord({ capabilities: VIEWER }))).toEqual({
      kind: "refused",
      refusal: { kind: "noEditAccess" },
    });
  });

  it("refuses the device before its unit is plugged in, when it is already known", () => {
    expect(admitUnit("minipar", undefined, onRecord({ capabilities: VIEWER })).kind).toBe(
      "refused",
    );
    expect(admitUnit("minipar", undefined, onRecord())).toEqual({ kind: "noUnit" });
  });

  it("admits nothing while the device is not named, not read or could not be read", () => {
    expect(admitUnit("minipar", MATCHED, { kind: "unmatched" })).toEqual({ kind: "unmatched" });
    expect(admitUnit("minipar", MATCHED, { kind: "reading" })).toEqual({ kind: "reading" });
    expect(admitUnit("minipar", MATCHED, { kind: "failed" })).toEqual({ kind: "unread" });
  });
});

describe("refuseWrite", () => {
  it("compares the family before the serial, as a run does", () => {
    expect(refuseWrite("minipar", { ...OTHER_UNIT, family: "multispeq" })?.kind).toBe(
      "wrongFamily",
    );
    expect(refuseWrite("minipar", OTHER_UNIT)?.kind).toBe("wrongUnit");
  });

  it("lets a unit that named nothing through, for the operator to confirm by name", () => {
    expect(refuseWrite("ambit", { family: "ambit", identity: { kind: "unnamed" } })).toBeNull();
    expect(refuseWrite("ambit", undefined)).toBeNull();
  });
});
