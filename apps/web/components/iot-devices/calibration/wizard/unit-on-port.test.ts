import { describe, expect, it } from "vitest";

import { unitOnPort } from "./unit-on-port";

const AMBIT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Ambit 93:B0",
  serialNumber: "A4:CF:12:AA:93:B0",
  deviceType: "ambit",
};

describe("unitOnPort", () => {
  it("waits while nothing has answered", () => {
    expect(unitOnPort(undefined, "ambit", [AMBIT])).toEqual({ kind: "waiting" });
  });

  // A MAC is printed with separators or without, and in either case; the fleet holds one
  // spelling and the console reports another.
  it("finds the device however the identifier is punctuated", () => {
    const found = unitOnPort("a4cf12aa93b0", "ambit", [AMBIT]);

    expect(found).toMatchObject({ kind: "registered", device: { id: AMBIT.id } });
  });

  // The sensor on the bench is often not the thing the platform has a row for.
  it("says so when the fleet holds no such unit", () => {
    expect(unitOnPort("ff:ff:ff:ff:ff:ff", "ambit", [AMBIT])).toEqual({
      kind: "unregistered",
      serial: "ff:ff:ff:ff:ff:ff",
    });
  });

  // Two families could print the same identifier, and a procedure only runs against the
  // family it was written for.
  it("will not take a matching serial from another family", () => {
    expect(unitOnPort("a4cf12aa93b0", "minipar", [AMBIT])).toMatchObject({ kind: "unregistered" });
  });

  describe("a MultispeQ, which reports four bytes of its Bluetooth address", () => {
    const multispeq = (id: string, serialNumber: string) => ({
      id,
      name: `MultispeQ ${serialNumber}`,
      serialNumber,
      deviceType: "multispeq",
    });
    const FIRST = multispeq("22222222-2222-4222-8222-222222222222", "0A:1B:2C:3D:4E:5F");
    const LAST = multispeq("33333333-3333-4333-8333-333333333333", "77:88:0A:1B:2C:3D");

    it("finds the one device whose address starts or ends with them", () => {
      expect(unitOnPort("0a:1b:2c:3d", "multispeq", [FIRST])).toMatchObject({
        kind: "registered",
        device: { id: FIRST.id },
      });
      expect(unitOnPort("0a:1b:2c:3d", "multispeq", [LAST])).toMatchObject({
        kind: "registered",
        device: { id: LAST.id },
      });
    });

    // Four bytes are never a key: two fitting devices refuse rather than pick one.
    it("picks neither of two devices that both fit", () => {
      expect(unitOnPort("0a:1b:2c:3d", "multispeq", [FIRST, LAST])).toEqual({
        kind: "ambiguous",
        serial: "0a:1b:2c:3d",
      });
    });

    it("finds no device whose address holds them only in the middle", () => {
      const middle = multispeq("44444444-4444-4444-8444-444444444444", "99:0A:1B:2C:3D:88");

      expect(unitOnPort("0a:1b:2c:3d", "multispeq", [middle])).toMatchObject({
        kind: "unregistered",
      });
    });
  });

  it("copes with a fleet that has not loaded yet", () => {
    expect(unitOnPort("a4cf12aa93b0", "ambit", undefined)).toMatchObject({ kind: "unregistered" });
  });
});
