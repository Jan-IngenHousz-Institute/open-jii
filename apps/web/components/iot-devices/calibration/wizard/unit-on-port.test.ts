import { describe, expect, it } from "vitest";

import {
  lookupSerial,
  mayBeUncomparableDevice,
  offersRegister,
  registerPrefill,
  unitOnPort,
} from "./unit-on-port";
import type { UnitOnPort } from "./unit-on-port";

const AMBIT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Ambit 93:B0",
  serialNumber: "A4:CF:12:AA:93:B0",
  deviceType: "ambit",
};

const MULTISPEQ = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "MultispeQ E4:F5",
  serialNumber: "A0:B1:C2:D3:E4:F5",
  deviceType: "multispeq",
};

const TYPED_MINIPAR = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "MiniPAR 07",
  serialNumber: "MP-07",
  deviceType: "minipar",
};

describe("unitOnPort", () => {
  it("waits while nothing has answered", () => {
    expect(unitOnPort(undefined, undefined)).toEqual({ kind: "waiting" });
  });

  it("says a unit that named no serial is unnamed", () => {
    expect(unitOnPort(" ", undefined)).toEqual({ kind: "unnamed" });
  });

  it("is the device the lookup found", () => {
    const found = unitOnPort("a4cf12aa93b0", { device: AMBIT });

    expect(found).toEqual({ kind: "registered", serial: "a4cf12aa93b0", device: AMBIT });
  });

  // The sensor on the bench is often not the thing the platform has a row for.
  it("says so when the lookup found no device", () => {
    expect(unitOnPort("ff:ff:ff:ff:ff:ff", { device: null })).toEqual({
      kind: "unregistered",
      serial: "ff:ff:ff:ff:ff:ff",
      uncomparable: [],
    });
  });

  // A pending or failed lookup proves nothing, so it never reads as a unit nobody registered.
  it("claims nothing while the lookup has not answered", () => {
    expect(unitOnPort("a4cf12aa93b0", undefined)).toEqual({
      kind: "unchecked",
      serial: "a4cf12aa93b0",
    });
  });

  it("says the platform failed to answer once the lookup failed", () => {
    expect(unitOnPort("a4cf12aa93b0", undefined, true)).toEqual({
      kind: "failed",
      serial: "a4cf12aa93b0",
    });
  });

  it("carries the devices a MultispeQ's four bytes fit, as the platform answered them", () => {
    expect(unitOnPort("c2:d3:e4:f5", { device: null, fits: [MULTISPEQ] })).toEqual({
      kind: "partial",
      reported: "c2:d3:e4:f5",
      fits: [MULTISPEQ],
    });
    expect(unitOnPort("b1:c2:d3:e4", { device: null, fits: [] })).toMatchObject({
      kind: "partial",
      fits: [],
    });
  });

  it("carries the MiniPARs a unit the lookup missed may be", () => {
    const MAC = "A4:CF:12:6B:3E:01";

    expect(unitOnPort(MAC, { device: null, uncomparable: [TYPED_MINIPAR] })).toEqual({
      kind: "unregistered",
      serial: MAC,
      uncomparable: [TYPED_MINIPAR],
    });
  });
});

describe("lookupSerial", () => {
  it("asks by the serial the unit reported", () => {
    expect(lookupSerial(" a4cf12aa93b0 ")).toBe("a4cf12aa93b0");
  });

  it("asks nothing for a unit that named no serial, or only separators", () => {
    expect(lookupSerial(undefined)).toBeNull();
    expect(lookupSerial("")).toBeNull();
    expect(lookupSerial("::")).toBeNull();
  });
});

describe("offersRegister", () => {
  const offered: { name: string; unit: UnitOnPort }[] = [
    {
      name: "a unit the lookup did not find",
      unit: { kind: "unregistered", serial: "S", uncomparable: [] },
    },
    { name: "a unit that named no serial", unit: { kind: "unnamed" } },
    {
      name: "a MultispeQ no device fits",
      unit: { kind: "partial", reported: "aa:bb:cc:dd", fits: [] },
    },
  ];
  const withheld: { name: string; unit: UnitOnPort }[] = [
    { name: "a registered unit", unit: { kind: "registered", serial: "S", device: AMBIT } },
    { name: "an unchecked unit", unit: { kind: "unchecked", serial: "S" } },
    { name: "a unit the platform could not be asked about", unit: { kind: "failed", serial: "S" } },
    { name: "an empty port", unit: { kind: "waiting" } },
    {
      name: "a MultispeQ a device fits",
      unit: { kind: "partial", reported: "c2:d3:e4:f5", fits: [MULTISPEQ] },
    },
  ];

  it.each(offered)("offers Register for $name", ({ unit }) => {
    expect(offersRegister(unit)).toBe(true);
  });

  it.each(withheld)("never offers Register for $name", ({ unit }) => {
    expect(offersRegister(unit)).toBe(false);
  });
});

describe("mayBeUncomparableDevice", () => {
  it("holds for a unit the lookup did not find while a device's serial cannot be compared", () => {
    expect(
      mayBeUncomparableDevice({ kind: "unregistered", serial: "S", uncomparable: [TYPED_MINIPAR] }),
    ).toBe(true);
  });

  it("holds for no other unit", () => {
    expect(mayBeUncomparableDevice({ kind: "unregistered", serial: "S", uncomparable: [] })).toBe(
      false,
    );
    expect(mayBeUncomparableDevice({ kind: "unnamed" })).toBe(false);
  });
});

describe("registerPrefill", () => {
  it("fills in the serial a unit reported", () => {
    expect(registerPrefill({ kind: "unregistered", serial: "A4:CF", uncomparable: [] })).toEqual({
      serialNumber: "A4:CF",
    });
  });

  it("leaves a MultispeQ's serial to be typed, holding the bytes it reported", () => {
    expect(registerPrefill({ kind: "partial", reported: "aa:bb:cc:dd", fits: [] })).toEqual({
      serialNumber: "",
      reportedAddressPart: "aa:bb:cc:dd",
    });
  });

  it("leaves the serial to be typed for a unit that named none", () => {
    expect(registerPrefill({ kind: "unnamed" })).toEqual({ serialNumber: "" });
  });
});
