import type { CertificateFate } from "@/hooks/iot/useAmbyteSettingsImage/certificate-watch";
import type { AmbyteUnitReport } from "@/hooks/iot/useBenchFlash/ambyte-unit-check";
import type {
  BenchFlashStage,
  BenchFlashStep,
  KeptRelease,
} from "@/hooks/iot/useBenchFlash/bench-flash";
import type { SettingsWrite } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import type { CheckedRelease, ReleaseCheck } from "@/hooks/iot/useBenchFlash/checked-release";
import { FirmwareFiles } from "@/hooks/iot/useBenchFlash/firmware-files";
import type { UnitStorage } from "@/hooks/iot/useBenchFlash/web-serial-access";
import type { BenchSource } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { flashChoice, isSameFirmwareVersion } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { getSensorFamilyLabel } from "@/util/sensor-family";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { identifyUnit } from "@repo/api/domains/iot/iot.schema";
import type { ReasonCode } from "@repo/api/shared/errors";
import type { DeviceIdentity } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

/** A reason code with its values, as the device action record keeps a failure's. */
export interface GroupFlashReason {
  code: ReasonCode;
  values: Record<string, unknown>;
}

export type LostCertificate = Exclude<CertificateFate, "kept">;

/** Why a member's flash failed. */
export interface GroupFlashFailure {
  reason: GroupFlashReason;
  /** Absent when the flash stopped before its row was started. */
  step?: BenchFlashStep;
  /** What the unit printed. */
  deviceMessage?: string;
  /** The platform did not take the failure. */
  isUnrecorded?: boolean;
  /** Set when no settings image came back and the device's certificate may not be the unit's. */
  certificate?: LostCertificate;
}

/** A flash stage, or what comes before it: checking the release, then issuing credentials. */
export type GroupRunStage = "downloading" | "issuing" | BenchFlashStage;

/** What a waiting restart check needs a person for: the port chosen again, or the unit replugged. */
export type PersonNeed = "choosePort" | "replug";

/** One member's row in a run. */
export type GroupFlashRow =
  | { kind: "waiting" }
  | { kind: "running"; stage: GroupRunStage; needsPerson: PersonNeed | null }
  /** `unit` is what an Ambyte reported once it named the thing name its credentials carry. */
  | { kind: "succeeded"; version: string; unit?: AmbyteUnitReport }
  | { kind: "skipped"; reason: GroupFlashReason }
  | ({ kind: "failed" } & GroupFlashFailure);

/** The release picked for a member's family, the one its unit runs, or why there is none. */
export type MemberRelease =
  /** `isDefault` while nobody picked it: the family's newest stable release. */
  | { kind: "picked"; release: FirmwareRelease; isDefault: boolean }
  /** Credentials only: the settings image goes on alone over the release the unit runs. */
  | { kind: "running" }
  | { kind: "none" }
  | { kind: "unread" };

/** A member the Bench tab matched to a unit, with the release picked for its family. */
export interface GroupFlashMember {
  deviceId: string;
  serialNumber: string;
  family: BenchFlashFamily;
  unitId: string;
  /** The address the unit gave before the run, on its port or in its bootloader. */
  unitSerial: string | undefined;
  source: BenchSource;
  release: MemberRelease;
  /** The whole version the unit printed when it connected. */
  reported: string | undefined;
  /** What an Ambyte's firmware declared about the measurements it keeps. */
  storage: UnitStorage;
}

/** The row a member's turn ends with. */
export type GroupFlashEndRow = Extract<GroupFlashRow, { kind: "succeeded" | "skipped" | "failed" }>;

export type MemberFlashEnd = Extract<GroupFlashRow, { kind: "succeeded" | "failed" }>;

/** Where the unit answered once its flash ended. */
export type UnitReturn = { kind: "port"; port: SerialPort } | { kind: "source" } | { kind: "lost" };

export interface MemberFlashReport {
  onStage(stage: BenchFlashStage): void;
  onNeedsPerson(needsPerson: PersonNeed | null): void;
}

/** How a member's flash ended, and the search for its unit that may still be going on. */
export interface MemberFlashed {
  end: MemberFlashEnd;
  unitReturn: Promise<UnitReturn>;
}

/** A release alone, or a settings image with a release or over the one the unit runs. */
export type MemberWrite =
  | { release: CheckedRelease }
  | { release: CheckedRelease | KeptRelease; settings: SettingsWrite };

/** Flashes one member's unit on the port it was handed, recording its rows. */
export interface MemberFlasher {
  /** Whether a release is fit for the member's unit, answered without its port. */
  check(
    member: GroupFlashMember,
    release: FirmwareRelease,
    files: FirmwareFiles,
  ): Promise<ReleaseCheck>;
  flash(
    member: GroupFlashMember,
    write: MemberWrite,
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

/** A member's credentials and settings image, issued, or the platform's refusal. */
export type IssuedSettings =
  | { kind: "issued"; settings: SettingsWrite }
  | { kind: "refused"; reason: GroupFlashReason; certificate?: LostCertificate };

/** Asks the platform for one member's credentials and settings image, for the firmware it will run. */
export interface MemberSettingsIssuer {
  issue(member: GroupFlashMember, firmwareVersion: string): Promise<IssuedSettings>;
}

export interface BenchUnitReader {
  /** The serial a connected unit names when asked again; undefined when it is gone or silent. */
  readSerial(unitId: string): Promise<string | undefined>;
}

/** Flash writes a release; Credentials also issues each member's settings image at its turn. */
export type GroupRunAction =
  | { kind: "flash" }
  | { kind: "credentials"; issuer: MemberSettingsIssuer; units: BenchUnitReader };

export interface GroupBenchFlashRunParts {
  action: GroupRunAction;
  members: GroupFlashMember[];
  flasher: MemberFlasher;
  bench: BenchHandOver;
  /** The release files earlier runs already read; without them this run reads its own. */
  files?: FirmwareFiles;
  onRow: (deviceId: string, row: GroupFlashRow) => void;
}

interface SkippedTurn {
  kind: "skip";
  reason: GroupFlashReason;
}

/** The version a unit runs and the older one a person picked for it. */
export interface GoesBack {
  running: string;
  version: string;
}

/** A connected member's turn in a Flash run: skipped with the reason, or the release it gets. */
export type FlashTurn =
  | SkippedTurn
  | { kind: "write"; release: FirmwareRelease; goesBack?: GoesBack };

/** A connected member's turn in a Credentials run: skipped, or the release its image goes with. */
export type CredentialsTurn =
  | SkippedTurn
  | { kind: "write"; release: FirmwareRelease | KeptRelease; goesBack?: GoesBack };

/**
 * Flashes a group's matched members one after another, one flasher on one port. A member that
 * fails or is unplugged ends its own row and the run goes on, and a member whose unit is no
 * longer connected at its turn is skipped. Stopping lets the running member finish, and the rest
 * stay waiting. A Credentials run holds one member's settings image at a time, issued at its turn
 * and dropped when the turn ends, however it ends.
 */
export class GroupBenchFlashRun {
  private isStopping = false;
  private held: SettingsWrite | null = null;
  private readonly files: FirmwareFiles;
  private readonly parts: GroupBenchFlashRunParts;
  private readonly ended = new Set<string>();

  constructor(parts: GroupBenchFlashRunParts) {
    this.files = parts.files ?? new FirmwareFiles();
    this.parts = { ...parts, onRow: (deviceId, row) => this.writeRow(parts, deviceId, row) };
  }

  stopAfterCurrent(): void {
    this.isStopping = true;
  }

  /** Whether a settings image that has not reached its unit is in memory now. */
  get holdsImage(): boolean {
    return this.held !== null;
  }

  async run(): Promise<void> {
    const { bench, onRow } = this.parts;

    for (const member of this.parts.members) {
      if (this.isStopping) {
        return;
      }

      // Unplugged, or opened again and not yet identified, since the run started.
      const hasLeft = !bench.isConnected(member.unitId);
      if (hasLeft) {
        onRow(member.deviceId, {
          kind: "skipped",
          reason: { code: "UNIT_NOT_CONNECTED", values: {} },
        });
        continue;
      }

      await this.take(member);
    }
  }

  static isEnd(row: GroupFlashRow): row is GroupFlashEndRow {
    return row.kind === "succeeded" || row.kind === "skipped" || row.kind === "failed";
  }

  /** What a connected unit said of its firmware, as its member carries it. */
  static firmwareOf(identity: DeviceIdentity): Pick<GroupFlashMember, "reported" | "storage"> {
    const { storage: formats } = identity;
    return {
      reported: identity.firmwareBuild ?? identity.firmwareVersion,
      storage: formats === undefined ? { kind: "unknown" } : { kind: "declared", formats },
    };
  }

  /** Whether a Flash run writes to a connected member, and with which release. */
  static flashTurnOf(member: GroupFlashMember): FlashTurn {
    return GroupBenchFlashRun.pickedTurnOf(member, { isAlreadyOnSkipped: true });
  }

  /**
   * Whether a Credentials run issues for and writes to a connected member. A unit already on the
   * picked release still takes the image, and one keeping its release must name it.
   */
  static credentialsTurnOf(member: GroupFlashMember): CredentialsTurn {
    if (member.release.kind !== "running") {
      return GroupBenchFlashRun.pickedTurnOf(member, { isAlreadyOnSkipped: false });
    }

    const { reported } = member;
    return reported === undefined
      ? { kind: "skip", reason: { code: "UNIT_NAMES_NO_FIRMWARE", values: {} } }
      : { kind: "write", release: { keeps: reported } };
  }

  /** An older release goes on only where it can keep the unit's data and a person picked it. */
  private static pickedTurnOf(
    member: GroupFlashMember,
    { isAlreadyOnSkipped }: { isAlreadyOnSkipped: boolean },
  ): FlashTurn {
    const productName = getSensorFamilyLabel(member.family);
    if (member.release.kind === "unread") {
      return { kind: "skip", reason: { code: "RELEASES_NOT_READ", values: { productName } } };
    }
    if (member.release.kind !== "picked") {
      return { kind: "skip", reason: { code: "NO_RELEASE_PICKED", values: { productName } } };
    }

    const { release, isDefault } = member.release;
    const { reported } = member;

    const isAlreadyOn =
      isAlreadyOnSkipped &&
      reported !== undefined &&
      isSameFirmwareVersion(reported, release.version);
    if (isAlreadyOn) {
      const reason: GroupFlashReason = {
        code: "ALREADY_ON_RELEASE",
        values: { version: release.version },
      };
      return { kind: "skip", reason };
    }

    if (reported === undefined) {
      return { kind: "write", release };
    }

    const choice = flashChoice(member.family, release.version, reported);
    const goesBack: GoesBack = { running: reported, version: release.version };
    const isLeftAsIs = choice === "older" || (choice === "fallback" && isDefault);
    if (isLeftAsIs) {
      return { kind: "skip", reason: { code: "RELEASE_OLDER_THAN_UNIT", values: { ...goesBack } } };
    }

    return choice === "fallback"
      ? { kind: "write", release, goesBack }
      : { kind: "write", release };
  }

  // The search for a failed unit's port still reports after its flash ended, over the reason.
  private writeRow({ onRow }: GroupBenchFlashRunParts, deviceId: string, row: GroupFlashRow): void {
    if (this.ended.has(deviceId)) {
      return;
    }

    if (GroupBenchFlashRun.isEnd(row)) {
      this.ended.add(deviceId);
    }
    onRow(deviceId, row);
  }

  private async take(member: GroupFlashMember): Promise<void> {
    const { action, onRow } = this.parts;

    if (action.kind === "flash") {
      const turn = GroupBenchFlashRun.flashTurnOf(member);
      if (turn.kind === "skip") {
        onRow(member.deviceId, { kind: "skipped", reason: turn.reason });
        return;
      }

      const release = await this.checkedFor(member, turn.release);
      if (release !== undefined) {
        await this.flashOne(member, { release });
      }
      return;
    }

    const turn = GroupBenchFlashRun.credentialsTurnOf(member);
    if (turn.kind === "skip") {
      onRow(member.deviceId, { kind: "skipped", reason: turn.reason });
      return;
    }

    // Issuing rotates the member's certificate, so a refused release ends the turn before it.
    const release =
      "keeps" in turn.release ? turn.release : await this.checkedFor(member, turn.release);
    if (release !== undefined) {
      await this.issueAndFlash(member, release, action);
    }
  }

  /** The release found fit for the member's unit, or undefined once its row says why it is not. */
  private async checkedFor(
    member: GroupFlashMember,
    release: FirmwareRelease,
  ): Promise<CheckedRelease | undefined> {
    const { flasher, onRow } = this.parts;
    onRow(member.deviceId, { kind: "running", stage: "downloading", needsPerson: null });

    const checked = await flasher.check(member, release, this.files);
    if (checked.outcome === "passed") {
      return checked.release;
    }

    const { step, code, values } = checked.failure;
    onRow(member.deviceId, { kind: "failed", reason: { code, values }, step });
    return undefined;
  }

  /** The settings image is issued just before the flash, so no other member's waits in memory. */
  private async issueAndFlash(
    member: GroupFlashMember,
    release: CheckedRelease | KeptRelease,
    { issuer, units }: Extract<GroupRunAction, { kind: "credentials" }>,
  ): Promise<void> {
    const { onRow } = this.parts;
    onRow(member.deviceId, { kind: "running", stage: "issuing", needsPerson: null });

    const refused = await this.unitRefusal(member, units);
    if (refused !== undefined) {
      onRow(member.deviceId, refused);
      return;
    }

    const firmwareVersion = "keeps" in release ? release.keeps : release.tag;
    const issued = await issuer.issue(member, firmwareVersion);
    if (issued.kind === "refused") {
      const { reason, certificate } = issued;
      onRow(member.deviceId, { kind: "failed", reason, step: "issue", certificate });
      return;
    }

    this.held = issued.settings;
    try {
      await this.flashOne(member, { release, settings: issued.settings });
    } finally {
      // A group run has no retry of held bytes: the member's next write issues again.
      this.held = null;
    }
  }

  /** Why no image may be issued for the unit on the member's port, asked straight before it is. */
  private async unitRefusal(
    member: GroupFlashMember,
    units: BenchUnitReader,
  ): Promise<GroupFlashEndRow | undefined> {
    const { serialNumber: deviceSerial, family, unitId } = member;
    const unit = identifyUnit(await units.readSerial(unitId), deviceSerial, family);

    if (unit.kind === "mismatch") {
      const values = { deviceSerial, reportedSerial: unit.reported };
      return { kind: "failed", reason: { code: "UNIT_MISMATCH", values }, step: "check_unit" };
    }
    if (unit.kind === "uncomparable") {
      const reason: GroupFlashReason = { code: "UNIT_NOT_COMPARABLE", values: { deviceSerial } };
      return { kind: "failed", reason, step: "check_unit" };
    }
    if (unit.kind !== "unnamed") {
      return undefined;
    }

    return this.parts.bench.isConnected(unitId)
      ? { kind: "failed", reason: { code: "UNIT_SILENT", values: {} }, step: "check_unit" }
      : { kind: "skipped", reason: { code: "UNIT_NOT_CONNECTED", values: {} } };
  }

  /** The group's connection is closed before the flash takes the port, and reopened after. */
  private async flashOne(member: GroupFlashMember, write: MemberWrite): Promise<void> {
    const { bench, flasher, onRow } = this.parts;
    let stage: BenchFlashStage = "connecting";
    let unitReturn: UnitReturn = { kind: "lost" };

    onRow(member.deviceId, { kind: "running", stage, needsPerson: null });
    await bench.close(member.unitId);

    try {
      const flashed = await flasher.flash(member, write, {
        onStage: (next) => {
          stage = next;
          onRow(member.deviceId, { kind: "running", stage, needsPerson: null });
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
