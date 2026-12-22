import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { createDeviceGroupMember } from "@/test/factories";
import { describe, expect, it } from "vitest";

import { GenericDeviceDriver } from "@repo/iot";
import type { SensorFamily } from "@repo/iot";

import { belongsToRoster, benchRoster } from "./group-bench-roster";

function unit(
  family: SensorFamily,
  serial: string | undefined,
  id = crypto.randomUUID(),
): BenchUnit {
  return {
    id,
    link: "usb",
    source: { kind: "mock", index: 1, family: "minipar" },
    state: {
      kind: "connected",
      family,
      identity: { family, deviceId: serial, raw: {} },
      serial,
      driver: new GenericDeviceDriver(),
    },
  };
}

const par = createDeviceGroupMember({ deviceType: "minipar", serialNumber: "A4:CF:12:6B:3E:01" });
const leaf = createDeviceGroupMember({ deviceType: "ambit", serialNumber: "98:3D:AE:01:02:03" });
const speq = createDeviceGroupMember({
  deviceType: "multispeq",
  serialNumber: "AA:BB:CC:DD:EE:FF",
});
const members = [par, leaf, speq];

describe("benchRoster", () => {
  it("matches a whole serial in its normalized form, within the unit's family", () => {
    const minipar = unit("minipar", "a4-cf-12-6b-3e-01");
    const wrongFamily = unit("ambit", "A4:CF:12:6B:3E:01");

    const roster = benchRoster([minipar, wrongFamily], members, new Map());

    expect(roster.units.map((standing) => standing.match.kind)).toEqual(["member", "outside"]);
    expect(roster.unitByMember.get(par.deviceId)).toBe(minipar);
  });

  it("holds a MultispeQ's four bytes as fits until one is confirmed", () => {
    const multispeq = unit("multispeq", "ccddeeff");

    const unconfirmed = benchRoster([multispeq], members, new Map());
    const confirmed = benchRoster([multispeq], members, new Map([[multispeq.id, speq.deviceId]]));

    expect(unconfirmed.units[0]?.match).toEqual({
      kind: "fits",
      reported: "ccddeeff",
      fits: [speq],
    });
    expect(unconfirmed.unitByMember.size).toBe(0);
    expect(confirmed.unitByMember.get(speq.deviceId)).toBe(multispeq);
  });

  it("asks the platform about four bytes that fit no member", () => {
    const roster = benchRoster([unit("multispeq", "01020304")], members, new Map());

    expect(roster.units[0]?.match).toEqual({
      kind: "outside",
      family: "multispeq",
      serial: "01020304",
    });
  });

  it("refuses a later unit that reports a serial already connected", () => {
    const first = unit("minipar", "A4:CF:12:6B:3E:01");
    const second = unit("minipar", "a4cf126b3e01");

    const roster = benchRoster([first, second], members, new Map());

    expect(roster.units.map((standing) => standing.match.kind)).toEqual(["member", "duplicate"]);
    expect(roster.unitByMember.get(par.deviceId)).toBe(first);
  });

  it("leaves a unit that reports no serial unmatched, and a closed one out", () => {
    const silent = unit("generic", undefined);
    const closed: BenchUnit = {
      ...unit("minipar", "A4:CF:12:6B:3E:01"),
      state: { kind: "closed" },
    };

    const roster = benchRoster([silent, closed], members, new Map());

    expect(roster.units.map((standing) => standing.match.kind)).toEqual(["noSerial"]);
    expect(roster.unitByMember.size).toBe(0);
  });
});

describe("belongsToRoster", () => {
  it("keeps a unit whose family and serial fit a member, and nothing else", () => {
    expect(belongsToRoster(members, "ambit", "98-3d-ae-01-02-03")).toBe(true);
    expect(belongsToRoster(members, "multispeq", "aabbccdd")).toBe(true);
    expect(belongsToRoster(members, "minipar", "98:3D:AE:01:02:03")).toBe(false);
    expect(belongsToRoster(members, "generic", undefined)).toBe(false);
  });
});
