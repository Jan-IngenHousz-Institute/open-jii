import type {
  BenchFailure,
  BenchRefusal,
  BenchUnit,
  BenchUnitState,
} from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";

import { serialsMatch } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { isMultispeqAddressPart, normalizedSerial } from "@repo/api/domains/iot/iot.schema";
import type { SensorFamily } from "@repo/iot";

/** Where a unit on this computer stands against the group's roster. */
export type BenchUnitMatch =
  | { kind: "identifying" }
  | { kind: "starting"; seconds: number }
  | { kind: "failed"; reason: BenchFailure }
  | { kind: "refused"; refusal: BenchRefusal }
  | { kind: "noSerial" }
  // Another unit connected before it already reports this serial.
  | { kind: "duplicate"; serial: string }
  | { kind: "member"; member: IotDeviceGroupMember }
  // A MultispeQ's four bytes, which pick no member until the bench operator confirms one.
  | { kind: "fits"; reported: string; fits: IotDeviceGroupMember[] }
  // No member: the platform is asked whether it is registered outside the group.
  | { kind: "outside"; family: SensorFamily; serial: string };

export interface BenchUnitStanding {
  unit: BenchUnit;
  match: BenchUnitMatch;
}

export interface BenchRoster {
  /** Every open unit, in connect order. */
  units: BenchUnitStanding[];
  /** The unit each member is on this computer through. */
  unitByMember: Map<string, BenchUnit>;
}

type OpenState = Exclude<BenchUnitState, { kind: "closed" }>;

function isFourBytes(serial: string, family: SensorFamily) {
  return family === "multispeq" && isMultispeqAddressPart(serial);
}

/** The members a reported serial picks, with the predicate the calibration checks use. */
export function membersFitting(
  members: IotDeviceGroupMember[],
  family: SensorFamily,
  serial: string,
): IotDeviceGroupMember[] {
  return members.filter(
    (member) => member.deviceType === family && serialsMatch(serial, member.serialNumber, family),
  );
}

/** Whether Reconnect keeps a unit: one whose family and serial fit a member. */
export function belongsToRoster(
  members: IotDeviceGroupMember[],
  family: SensorFamily,
  serial: string | undefined,
): boolean {
  const reported = serial?.trim() ?? "";
  return reported !== "" && membersFitting(members, family, reported).length > 0;
}

/**
 * Each unit against the roster. A whole serial picks the member whose normalized serial equals
 * it; a MultispeQ's four bytes pick only the member the operator confirmed (`confirmed`, by unit
 * id). The first unit to report a serial holds it, and a later one is refused on its own row.
 */
export function benchRoster(
  units: BenchUnit[],
  members: IotDeviceGroupMember[],
  confirmed: ReadonlyMap<string, string>,
): BenchRoster {
  const reported = new Set<string>();
  const unitByMember = new Map<string, BenchUnit>();

  function standing(unitId: string, state: OpenState): BenchUnitMatch {
    if (state.kind === "identifying") {
      return { kind: "identifying" };
    }
    if (state.kind === "starting") {
      return { kind: "starting", seconds: state.seconds };
    }
    if (state.kind === "failed") {
      return { kind: "failed", reason: state.reason };
    }
    if (state.refusal !== undefined) {
      return { kind: "refused", refusal: state.refusal };
    }

    const serial = state.serial?.trim() ?? "";
    if (serial === "") {
      return { kind: "noSerial" };
    }

    const key = `${state.family}:${normalizedSerial(serial)}`;
    if (reported.has(key)) {
      return { kind: "duplicate", serial };
    }
    reported.add(key);

    const fits = membersFitting(members, state.family, serial).filter(
      (member) => !unitByMember.has(member.deviceId),
    );
    if (!isFourBytes(serial, state.family)) {
      const member = fits.at(0);
      return member === undefined
        ? { kind: "outside", family: state.family, serial }
        : { kind: "member", member };
    }

    const chosen = fits.find((member) => member.deviceId === confirmed.get(unitId));
    if (chosen !== undefined) {
      return { kind: "member", member: chosen };
    }
    return fits.length === 0
      ? { kind: "outside", family: state.family, serial }
      : { kind: "fits", reported: serial, fits };
  }

  const standings = units.flatMap((unit) => {
    if (unit.state.kind === "closed") {
      return [];
    }

    const match = standing(unit.id, unit.state);
    if (match.kind === "member") {
      unitByMember.set(match.member.deviceId, unit);
    }
    return [{ unit, match }];
  });

  return { units: standings, unitByMember };
}
