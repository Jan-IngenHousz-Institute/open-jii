import { describe, expect, it } from "vitest";

import type { IotDevice, LookupIotDeviceResponse } from "@repo/api/domains/iot/iot.schema";

import type { SensorKey } from "./sensor-registration";
import {
  deviceOfSensor,
  isRegisterableSensor,
  sensorKey,
  sensorRegistration,
  typedAddress,
} from "./sensor-registration";

const DEVICE: IotDevice = {
  id: "11111111-1111-4111-8111-111111111111",
  thingName: "multispeq_a0b1c2d3e4f5",
  thingArn: null,
  serialNumber: "A0:B1:C2:D3:E4:F5",
  name: null,
  deviceType: "multispeq",
  status: "registered",
  certificateId: null,
  certificateArn: null,
  createdBy: "22222222-2222-4222-8222-222222222222",
  organizationId: null,
  visibility: "private",
  benchReferenceAt: null,
  benchReferenceBy: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const TYPED_MINIPAR: IotDevice = {
  ...DEVICE,
  id: "55555555-5555-4555-8555-555555555555",
  deviceType: "minipar",
  serialNumber: "MP-0042",
};

describe("isRegisterableSensor", () => {
  it("names the Ambit, the MiniPAR and the MultispeQ", () => {
    expect(isRegisterableSensor("ambit")).toBe(true);
    expect(isRegisterableSensor("minipar")).toBe(true);
    expect(isRegisterableSensor("multispeq")).toBe(true);
  });

  it("leaves out an Ambyte, a phone and a generic device", () => {
    expect(isRegisterableSensor("ambyte")).toBe(false);
    expect(isRegisterableSensor("mobile")).toBe(false);
    expect(isRegisterableSensor("generic")).toBe(false);
  });
});

describe("sensorKey", () => {
  it("keys a MiniPAR by the MAC its identity carries", () => {
    expect(sensorKey("minipar", "A4:CF:12:6B:3E:01", undefined)).toEqual({
      kind: "serial",
      family: "minipar",
      serial: "A4:CF:12:6B:3E:01",
    });
  });

  it("keys an Ambit by the serial it reported", () => {
    expect(sensorKey("ambit", "24:6F:28:AA:BB:CC", undefined)).toEqual({
      kind: "serial",
      family: "ambit",
      serial: "24:6F:28:AA:BB:CC",
    });
  });

  it("has no key for a sensor that reported no serial", () => {
    expect(sensorKey("minipar", undefined, undefined)).toBeUndefined();
    expect(sensorKey("ambit", undefined, undefined)).toBeUndefined();
  });

  it("keys a MultispeQ over Bluetooth by the address the phone connected to, never its four bytes", () => {
    expect(sensorKey("multispeq", "a0b1c2d3", "A0:B1:C2:D3:E4:F5")).toEqual({
      kind: "serial",
      family: "multispeq",
      serial: "A0:B1:C2:D3:E4:F5",
    });
  });

  it("asks only which devices the four bytes of a MultispeQ over USB fit", () => {
    expect(sensorKey("multispeq", "a0:b1:c2:d3", undefined)).toEqual({
      kind: "addressPart",
      family: "multispeq",
      addressPart: "a0:b1:c2:d3",
    });
  });

  it("keys a MultispeQ over USB that reports a whole address by that address", () => {
    expect(sensorKey("multispeq", "a0b1c2d3e4f5", undefined)).toEqual({
      kind: "serial",
      family: "multispeq",
      serial: "a0b1c2d3e4f5",
    });
  });

  it("has no key for a MultispeQ over USB that reports neither four nor six bytes", () => {
    expect(sensorKey("multispeq", "mock-1", undefined)).toBeUndefined();
    expect(sensorKey("multispeq", undefined, undefined)).toBeUndefined();
  });
});

describe("sensorRegistration", () => {
  const serial: SensorKey = { kind: "serial", family: "minipar", serial: "A4:CF:12:6B:3E:01" };
  const addressPart: SensorKey = {
    kind: "addressPart",
    family: "multispeq",
    addressPart: "a0b1c2d3",
  };

  it("says nothing offline, even with an earlier answer", () => {
    expect(sensorRegistration(serial, { device: null }, false)).toEqual({ kind: "unknown" });
  });

  it("says nothing before the lookup answers", () => {
    expect(sensorRegistration(serial, undefined, true)).toEqual({ kind: "unknown" });
  });

  it("says a lookup failed only while the phone is online and holds no answer", () => {
    const failed = (answer: LookupIotDeviceResponse | undefined, isOnline: boolean) =>
      sensorRegistration(serial, answer, isOnline, undefined, true);

    expect(failed(undefined, true)).toEqual({ kind: "lookupFailed", key: serial });
    expect(failed(undefined, false)).toEqual({ kind: "unknown" });
    expect(failed({ device: null }, true)).toEqual({ kind: "unregistered", key: serial });
  });

  it("says nothing for a sensor without a key", () => {
    expect(sensorRegistration(undefined, { device: null }, true)).toEqual({ kind: "unknown" });
  });

  it("is unregistered when nobody the operator can see holds the serial", () => {
    expect(sensorRegistration(serial, { device: null }, true)).toEqual({
      kind: "unregistered",
      key: serial,
    });
  });

  it("is registered when the lookup finds the device", () => {
    expect(sensorRegistration(serial, { device: DEVICE }, true)).toEqual({
      kind: "registered",
      key: serial,
      device: DEVICE,
    });
  });

  it("is registered as the one device the four bytes fit", () => {
    expect(sensorRegistration(addressPart, { device: null, fits: [DEVICE] }, true)).toEqual({
      kind: "registered",
      key: addressPart,
      device: DEVICE,
    });
  });

  it("is registered without naming a device when the four bytes fit several", () => {
    const other = { ...DEVICE, id: "44444444-4444-4444-8444-444444444444" };
    expect(sensorRegistration(addressPart, { device: null, fits: [DEVICE, other] }, true)).toEqual({
      kind: "registered",
      key: addressPart,
      device: null,
    });
  });

  it("is unregistered when the four bytes fit no device", () => {
    expect(sensorRegistration(addressPart, { device: null, fits: [] }, true)).toEqual({
      kind: "unregistered",
      key: addressPart,
    });
  });

  it("may be any of the devices under a typed serial, and names none of them itself", () => {
    expect(
      sensorRegistration(serial, { device: null, uncomparable: [TYPED_MINIPAR] }, true),
    ).toEqual({
      kind: "mayBeRegistered",
      key: serial,
      candidates: [TYPED_MINIPAR],
      chosen: null,
    });
  });

  it("is the candidate the operator chose", () => {
    const answer = { device: null, uncomparable: [TYPED_MINIPAR] };

    const registration = sensorRegistration(serial, answer, true, TYPED_MINIPAR.id);

    expect(registration).toMatchObject({ kind: "mayBeRegistered", chosen: TYPED_MINIPAR });
    expect(deviceOfSensor(registration)).toEqual(TYPED_MINIPAR);
  });

  it("drops a choice the lookup no longer answers, such as a device retired since", () => {
    const answer = { device: null, uncomparable: [TYPED_MINIPAR] };

    const registration = sensorRegistration(serial, answer, true, DEVICE.id);

    expect(registration).toMatchObject({ kind: "mayBeRegistered", chosen: null });
    expect(deviceOfSensor(registration)).toBeUndefined();
  });

  it("is the device under its own serial, whatever the operator chose before", () => {
    const answer = { device: DEVICE, uncomparable: [TYPED_MINIPAR] };

    expect(deviceOfSensor(sensorRegistration(serial, answer, true, TYPED_MINIPAR.id))).toEqual(
      DEVICE,
    );
  });

  it("is unregistered when no device under a typed serial could be this sensor", () => {
    expect(sensorRegistration(serial, { device: null, uncomparable: [] }, true)).toEqual({
      kind: "unregistered",
      key: serial,
    });
  });
});

describe("typedAddress", () => {
  it("is incomplete until it is six hexadecimal pairs", () => {
    expect(typedAddress("", "a0b1c2d3")).toBe("incomplete");
    expect(typedAddress("A0:B1:C2:D3:E4", "a0b1c2d3")).toBe("incomplete");
    expect(typedAddress("A0:B1:C2:D3:E4:G5", "a0b1c2d3")).toBe("incomplete");
  });

  it("holds the four bytes at the start or the end, with or without colons", () => {
    expect(typedAddress("A0:B1:C2:D3:E4:F5", "a0b1c2d3")).toBe("holds");
    expect(typedAddress("e4f5a0b1c2d3", "A0:B1:C2:D3")).toBe("holds");
  });

  it("takes either spelling in any letter case", () => {
    expect(typedAddress("a0:b1:c2:d3:e4:f5", "a0b1c2d3")).toBe("holds");
    expect(typedAddress("A0B1C2D3E4F5", "a0b1c2d3")).toBe("holds");
  });

  it("is incomplete for six bytes joined any other way", () => {
    expect(typedAddress("A0 B1 C2 D3 E4 F5", "a0b1c2d3")).toBe("incomplete");
    expect(typedAddress("A0B-1C2D3E4F5", "a0b1c2d3")).toBe("incomplete");
    expect(typedAddress("A0-B1-C2-D3-E4-F5", "a0b1c2d3")).toBe("incomplete");
    expect(typedAddress("A0:B1C2:D3:E4:F5", "a0b1c2d3")).toBe("incomplete");
  });

  it("names another unit when the four bytes sit in the middle or nowhere", () => {
    expect(typedAddress("E4:A0:B1:C2:D3:F5", "a0b1c2d3")).toBe("otherUnit");
    expect(typedAddress("11:22:33:44:55:66", "a0b1c2d3")).toBe("otherUnit");
  });
});
