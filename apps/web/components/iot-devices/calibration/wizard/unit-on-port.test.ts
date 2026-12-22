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
    expect(unitOnPort(undefined, "ambit", undefined, undefined)).toEqual({ kind: "waiting" });
  });

  it("says a unit that named no serial is unnamed", () => {
    expect(unitOnPort(" ", "minipar", undefined, undefined)).toEqual({ kind: "unnamed" });
  });

  it("is the device the lookup found", () => {
    const found = unitOnPort("a4cf12aa93b0", "ambit", { device: AMBIT }, undefined);

    expect(found).toEqual({ kind: "registered", serial: "a4cf12aa93b0", device: AMBIT });
  });

  // The sensor on the bench is often not the thing the platform has a row for.
  it("says so when the lookup found no device", () => {
    expect(unitOnPort("ff:ff:ff:ff:ff:ff", "ambit", { device: null }, undefined)).toEqual({
      kind: "unregistered",
      serial: "ff:ff:ff:ff:ff:ff",
      uncomparable: [],
    });
  });

  // A pending or failed lookup proves nothing, so it never reads as a unit nobody registered.
  it("claims nothing while the lookup has not answered", () => {
    expect(unitOnPort("a4cf12aa93b0", "ambit", undefined, undefined)).toEqual({
      kind: "unchecked",
      serial: "a4cf12aa93b0",
    });
  });

  it("says the platform failed to answer once the lookup failed", () => {
    expect(unitOnPort("a4cf12aa93b0", "ambit", undefined, undefined, true)).toEqual({
      kind: "failed",
      serial: "a4cf12aa93b0",
    });
  });

  describe("a MultispeQ, which reports four bytes of its address", () => {
    it("holds them against the devices whose address starts or ends with them", () => {
      const other = { ...MULTISPEQ, id: "x", serialNumber: "11:22:33:44:55:66" };

      expect(unitOnPort("c2:d3:e4:f5", "multispeq", undefined, [MULTISPEQ, other])).toEqual({
        kind: "partial",
        reported: "c2:d3:e4:f5",
        fits: [MULTISPEQ],
      });
    });

    it("finds none for bytes in the middle of an address, or in another family's", () => {
      const ambit = { ...AMBIT, serialNumber: "A0:B1:C2:D3:E4:F5" };

      expect(unitOnPort("b1:c2:d3:e4", "multispeq", undefined, [MULTISPEQ, ambit])).toMatchObject({
        kind: "partial",
        fits: [],
      });
    });

    it("claims nothing before the device list has loaded", () => {
      expect(unitOnPort("c2:d3:e4:f5", "multispeq", undefined, undefined)).toMatchObject({
        kind: "unchecked",
      });
    });

    it("says the platform failed to answer once the device list failed", () => {
      expect(unitOnPort("c2:d3:e4:f5", "multispeq", undefined, undefined, true)).toMatchObject({
        kind: "failed",
      });
    });

    it("is looked up like any serial once it reports its full address", () => {
      expect(
        unitOnPort("A0:B1:C2:D3:E4:F5", "multispeq", { device: MULTISPEQ }, undefined),
      ).toMatchObject({ kind: "registered", device: MULTISPEQ });
    });
  });

  describe("a MiniPAR the lookup did not find", () => {
    const MAC = "A4:CF:12:6B:3E:01";

    it("carries the MiniPARs registered under a serial that is not a MAC", () => {
      const byMac = { ...TYPED_MINIPAR, id: "m", serialNumber: "11:22:33:44:55:66" };
      const typedAmbit = { ...AMBIT, serialNumber: "MP-08" };

      expect(
        unitOnPort(MAC, "minipar", { device: null }, [TYPED_MINIPAR, byMac, typedAmbit]),
      ).toEqual({ kind: "unregistered", serial: MAC, uncomparable: [TYPED_MINIPAR] });
    });

    it("claims nothing before the device list has loaded", () => {
      expect(unitOnPort(MAC, "minipar", { device: null }, undefined)).toEqual({
        kind: "unchecked",
        serial: MAC,
      });
    });

    it("says the platform failed to answer once the device list failed", () => {
      expect(unitOnPort(MAC, "minipar", { device: null }, undefined, true)).toEqual({
        kind: "failed",
        serial: MAC,
      });
    });
  });
});

describe("lookupSerial", () => {
  it("asks by the serial the unit reported", () => {
    expect(lookupSerial(" a4cf12aa93b0 ", "ambit")).toBe("a4cf12aa93b0");
  });

  it("asks nothing for a unit that named no serial, or only separators", () => {
    expect(lookupSerial(undefined, "minipar")).toBeNull();
    expect(lookupSerial("", "minipar")).toBeNull();
    expect(lookupSerial("::", "ambit")).toBeNull();
  });

  // Four bytes are never a registration key, so no device is ever found by them.
  it("never asks by the four bytes a MultispeQ reports", () => {
    expect(lookupSerial("aa:bb:cc:dd", "multispeq")).toBeNull();
    expect(lookupSerial("aa:bb:cc:dd", "ambit")).toBe("aa:bb:cc:dd");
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
