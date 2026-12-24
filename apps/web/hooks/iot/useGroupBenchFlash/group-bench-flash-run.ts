import type { BenchFlashStage, BenchFlashStep } from "@/hooks/iot/useBenchFlash/bench-flash";
import type { BenchSource } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { flashChoice, isSameFirmwareVersion } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { getSensorFamilyLabel } from "@/util/sensor-family";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { ReasonCode } from "@repo/api/shared/errors";
import type { SerialPort } from "@repo/iot/transport/web";

/** A reason code with its values, as the device action record keeps a failure's. */
export interface GroupFlashReason {
  code: ReasonCode;
  values: Record<string, unknown>;
}

/** One member's row in a run. */
export type GroupFlashRow =
  | { kind: "waiting" }
  | { kind: "running"; stage: BenchFlashStage; needsPerson: boolean }
  | { kind: "succeeded"; version: string }
  | { kind: "skipped"; reason: GroupFlashReason }
  /** `step` is absent when the flash stopped before its row was started. */
  | { kind: "failed"; reason: GroupFlashReason; step?: BenchFlashStep; deviceMessage?: string };

/** The release picked for a member's family, or why there is none. */
export type MemberRelease =
  | { kind: "picked"; release: FirmwareRelease }
  | { kind: "none" }
  | { kind: "unread" };

/** A member the Bench tab matched to a unit, with the release picked for its family. */
export interface GroupFlashMember {
  deviceId: string;
  serialNumber: string;
  family: BenchFlashFamily;
  unitId: string;
  source: BenchSource;
  release: MemberRelease;
  /** The version the unit reported when it connected. */
  reported: string | undefined;
}

export type MemberFlashEnd = Extract<GroupFlashRow, { kind: "succeeded" | "failed" }>;

/** Where the unit answered once its flash ended. */
export type UnitReturn = { kind: "port"; port: SerialPort } | { kind: "source" } | { kind: "lost" };

export interface MemberFlashReport {
  onStage(stage: BenchFlashStage): void;
  /** The restart check found no port on its own, so a person has to choose it again. */
  onNeedsPerson(needsPerson: boolean): void;
}

/** How a member's flash ended, and the search for its unit that may still be going on. */
export interface MemberFlashed {
  end: MemberFlashEnd;
  unitReturn: Promise<UnitReturn>;
}

/** Flashes one member's unit on the port it was handed, recording its flash row. */
export interface MemberFlasher {
  flash(
    member: GroupFlashMember,
    release: FirmwareRelease,
    report: MemberFlashReport,
  ): Promise<MemberFlashed>;
  /** Hands the waiting restart check a port a person chose again. */
  offer(port: SerialPort): void;
}

/** The group's own connection on each unit, closed while a flash holds its port. */
export interface BenchHandOver {
  isConnected(unitId: string): boolean;
  close(unitId: string): Promise<void>;
  reopen(unitId: string, port?: SerialPort): Promise<void>;
  remove(unitId: string): Promise<void>;
}

export interface GroupBenchFlashRunParts {
  members: GroupFlashMember[];
  flasher: MemberFlasher;
  bench: BenchHandOver;
  onRow: (deviceId: string, row: GroupFlashRow) => void;
}

/**
 * Flashes a group's matched members one after another, one flasher on one port. A member that
 * fails or is unplugged ends its own row and the run goes on, and a member whose unit is no
 * longer connected at its turn is skipped. Stopping lets the running member finish, and the rest
 * stay waiting.
 */
export class GroupBenchFlashRun {
  private isStopping = false;

  constructor(private readonly parts: GroupBenchFlashRunParts) {}

  stopAfterCurrent(): void {
    this.isStopping = true;
  }

  async run(): Promise<void> {
    for (const member of this.parts.members) {
      if (this.isStopping) {
        return;
      }

      const turn = this.turnOf(member);
      if (turn.kind === "skip") {
        this.parts.onRow(member.deviceId, { kind: "skipped", reason: turn.reason });
        continue;
      }

      await this.flashOne(member, turn.release);
    }
  }

  private turnOf(
    member: GroupFlashMember,
  ): { kind: "skip"; reason: GroupFlashReason } | { kind: "flash"; release: FirmwareRelease } {
    // Unplugged, or opened again and not yet identified, since the run started.
    const hasLeft = !this.parts.bench.isConnected(member.unitId);
    if (hasLeft) {
      return { kind: "skip", reason: { code: "UNIT_NOT_CONNECTED", values: {} } };
    }

    const productName = getSensorFamilyLabel(member.family);
    if (member.release.kind === "unread") {
      return { kind: "skip", reason: { code: "RELEASES_NOT_READ", values: { productName } } };
    }
    if (member.release.kind === "none") {
      return { kind: "skip", reason: { code: "NO_RELEASE_PICKED", values: { productName } } };
    }

    const { release } = member.release;
    const { reported } = member;

    const isAlreadyOn = reported !== undefined && isSameFirmwareVersion(reported, release.version);
    if (isAlreadyOn) {
      const reason: GroupFlashReason = {
        code: "ALREADY_ON_RELEASE",
        values: { version: release.version },
      };
      return { kind: "skip", reason };
    }

    const isOlder = reported !== undefined && flashChoice(release.version, reported) === "older";
    if (isOlder) {
      const reason: GroupFlashReason = {
        code: "RELEASE_OLDER_THAN_UNIT",
        values: { version: release.version, running: reported },
      };
      return { kind: "skip", reason };
    }

    return { kind: "flash", release };
  }

  /** The group's connection is closed before the flash takes the port, and reopened after. */
  private async flashOne(member: GroupFlashMember, release: FirmwareRelease): Promise<void> {
    const { bench, flasher, onRow } = this.parts;
    let stage: BenchFlashStage = "downloading";
    let unitReturn: UnitReturn = { kind: "lost" };

    onRow(member.deviceId, { kind: "running", stage, needsPerson: false });
    await bench.close(member.unitId);

    try {
      const flashed = await flasher.flash(member, release, {
        onStage: (next) => {
          stage = next;
          onRow(member.deviceId, { kind: "running", stage, needsPerson: false });
        },
        onNeedsPerson: (needsPerson) => {
          onRow(member.deviceId, { kind: "running", stage, needsPerson });
        },
      });
      // The row ends with the flash; the next member waits for the unit's port.
      onRow(member.deviceId, flashed.end);
      unitReturn = await flashed.unitReturn;
    } finally {
      await this.handBack(member, unitReturn);
    }
  }

  /** A unit that did not come back is dropped, so Reconnect opens its port when it returns. */
  private async handBack(member: GroupFlashMember, unitReturn: UnitReturn): Promise<void> {
    const { bench } = this.parts;
    switch (unitReturn.kind) {
      case "port":
        await bench.reopen(member.unitId, unitReturn.port);
        return;
      case "source":
        await bench.reopen(member.unitId);
        return;
      case "lost":
        await bench.remove(member.unitId);
        return;
    }
  }
}
