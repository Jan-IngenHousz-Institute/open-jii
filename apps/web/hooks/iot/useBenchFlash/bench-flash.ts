import { isSameFirmwareVersion } from "@/util/firmware-family";

import { MAX_DEVICE_MESSAGE_LENGTH } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type {
  DeviceAction,
  FlashWritten,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { identifyUnit, isComparableSerial } from "@repo/api/domains/iot/iot.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type { ReasonCode, ReasonCodeDetails } from "@repo/api/shared/errors";
import type {
  AmbyteIdentity,
  FlashBootloader,
  FlashFamilySpec,
  FlashImage,
  FlashProgress,
} from "@repo/iot";
import { FlashPlan, FlashRefusedError, Md5 } from "@repo/iot";

import type { AmbyteUnitReport } from "./ambyte-unit-check";
import type { AmbyteWifiOutcome } from "./ambyte-wifi-check";
import type { CheckedRelease } from "./checked-release";
import { FlashStopped } from "./flash-stopped";
import { ResultNotRecorded } from "./result-not-recorded";

/** The steps that run once every image was read back, so a flash that stops there put its release on. */
const STEPS_AFTER_VERIFY = ["restart", "check_identity"] as const;

/** Where a flash stopped, as the device action record keeps it. */
export const BENCH_FLASH_STEPS = [
  "download",
  "check_release",
  "check_storage",
  "connect",
  "check_unit",
  "check_partition_table",
  "write",
  "verify",
  ...STEPS_AFTER_VERIFY,
  "record",
  "issue",
] as const;

export type BenchFlashStep = (typeof BENCH_FLASH_STEPS)[number];

export const isStepAfterVerify = (step: string) =>
  STEPS_AFTER_VERIFY.some((after) => after === step);

/** The steps that stop a flash once its first write has begun. */
const STEPS_AFTER_WRITING: readonly BenchFlashStep[] = ["write", "verify", ...STEPS_AFTER_VERIFY];

/** Whether a flash that stopped at this step left the unit as it was. */
export function isBeforeFirstWrite(step: BenchFlashStep): boolean {
  return !STEPS_AFTER_WRITING.includes(step);
}

/**
 * The release whose write onto a device failed part way at a bench, from the device's flashes,
 * newest first. A flash that stopped before its first write left the unit as it was, so the one
 * before it still tells. A flash with no result tells nothing: its release may never have passed
 * the check.
 */
export function unfinishedWriteOf(flashes: readonly DeviceAction[]): FlashWritten | null {
  for (const entry of flashes) {
    const step = BENCH_FLASH_STEPS.find((known) => known === entry.failure?.step);
    const isKnownFailure =
      entry.kind === "flash" && entry.channel === "bench" && entry.outcome === "failed";
    if (!isKnownFailure || step === undefined) {
      return null;
    }

    if (!isBeforeFirstWrite(step)) {
      return entry.written;
    }
  }

  return null;
}

export type BenchFlashStage =
  | "connecting"
  | "writing"
  | "verifying"
  | "restarting"
  /** Every row is finished; the unit has yet to join its network. */
  | "joining";

export type BenchFlashFailure = {
  [Code in ReasonCode]: {
    step: BenchFlashStep;
    code: Code;
    values: ReasonCodeDetails<Code>;
    deviceMessage?: string;
  };
}[ReasonCode];

/** `unit` is what a family that reports more than its version said after the restart. */
export type BenchFlashResult =
  | { outcome: "succeeded"; unit?: AmbyteUnitReport }
  | { outcome: "failed"; failure: BenchFlashFailure };

/** A row of the action record: started before anything is written, finished once. */
export interface BenchFlashRecord {
  start(): Promise<void>;
  finish(result: BenchFlashResult): Promise<void>;
}

export interface RestartReport {
  /** The version the restarted unit reported, absent when it said nothing by the deadline. */
  version?: string;
  /** What the unit printed on the port after it restarted. */
  printed: string;
  /** An Ambyte's `identity`, when that is how it reported its version. */
  identity?: AmbyteIdentity;
  /** The MAC of another unit, when only that one answered. */
  otherSerial?: string;
}

export interface UnitRestart {
  /** `chipMac` is the unit's own, read in its bootloader, whatever its device is registered as. */
  awaitReport(deadline: number, chipMac: string): Promise<RestartReport>;
}

/** The release the unit runs, left in place while only per-unit images are written. */
export interface KeptRelease {
  keeps: string;
}

export type UnitCheckResult =
  | { outcome: "passed"; unit: AmbyteUnitReport }
  | { outcome: "failed"; failure: BenchFlashFailure };

/** What the restarted unit must report beyond its version, for a family that reports more. */
export interface UnitCheck {
  run(report: RestartReport): Promise<UnitCheckResult>;
}

/** Whether a unit whose write is recorded joined its network. It never throws. */
export interface UnitNetworkCheck {
  run(): Promise<AmbyteWifiOutcome>;
}

/** Another registered device than the one a flash is meant for. */
export type OtherDevice = Pick<IotDevice, "name" | "serialNumber">;

export interface BenchFlashParts {
  spec: FlashFamilySpec;
  deviceSerial: string;
  /** The address the unit gave before the flash, on its port or in its bootloader. */
  unitSerial: string | undefined;
  /** The other device a chip's MAC is registered as, or null. It throws without an answer. */
  otherDeviceOf: (chipMac: string) => Promise<OtherDevice | null>;
  release: CheckedRelease | KeptRelease;
  /** A per-unit image written in the same session, such as an Ambyte's settings image. */
  settings?: FlashImage;
  /** The network the settings image names, which a row's readers may not all know. */
  networkName?: string;
  bootloader: FlashBootloader;
  /** Every row this session finishes, such as the flash and the credentials write. */
  records: readonly BenchFlashRecord[];
  restart: UnitRestart;
  check?: UnitCheck;
  /** Asked only of a unit whose check passed. */
  network?: UnitNetworkCheck;
  onStage: (stage: BenchFlashStage) => void;
  onProgress: (progress: FlashProgress) => void;
  now?: () => number;
}

/** A unit that restarts after recovering its storage or re-enumerating its port can take over 90 s. */
export const RESTART_WAIT_SECONDS = 180;

const PARTITION_TABLE_OFFSET = 0x8000;

/** esptool-js pads each image to a whole word with 0xff before writing it. */
const padToWord = (data: Uint8Array) => {
  const padded = new Uint8Array(Math.ceil(data.length / 4) * 4).fill(0xff);
  padded.set(data);
  return padded;
};

const RECORD_REFUSED: BenchFlashResult = {
  outcome: "failed",
  failure: { step: "record", code: "RECORD_REFUSED", values: {} },
};

const NETWORK_NAME_MASK = "[SSID]";
const ACCESS_POINT_MASK = "[BSSID]";

/**
 * The lines in which an Ambyte's firmware, and the Wi-Fi driver under it, print the name of the
 * network they join. A name can hold a quote or a comma, and a line can be cut short.
 */
const AMBYTE_NETWORK_LINES: readonly RegExp[] = [
  /(Associated with AP ).*/g,
  /(applying seeded credentials for SSID ).*/g,
  /(wifi:\s*connected with )(?:.*(?=, aid)|.*)/g,
];

/**
 * The Wi-Fi driver's lines that give its access point's address, which a map of networks turns
 * into a place. A line cut short can end inside the address.
 */
const AMBYTE_ACCESS_POINT_LINES: readonly RegExp[] = [
  /(\bbssid\s*[=:]\s*)[0-9a-f:]+/gi,
  /(wifi:\s*<ba-add>.*\(ifx:\s*\d+,\s*)[0-9a-f:]+/gi,
];

/**
 * One flash of one checked release onto one registered unit at a bench, with any per-unit image,
 * or of per-unit images alone over the release it runs. Every check that can refuse runs before the
 * first write, and every way it stops finishes each row as failed with the step and the reason,
 * so no row is left started by something the page detected.
 */
export class BenchFlash {
  constructor(private readonly parts: BenchFlashParts) {}

  async run(): Promise<BenchFlashResult> {
    await this.startRecords();

    const result = await this.attempt();

    await BenchFlash.finish(this.parts.records, result);
    return this.withNetwork(result);
  }

  /** Every row is tried whatever became of the others, so one refusal leaves only its own started. */
  private static async finish(
    records: readonly BenchFlashRecord[],
    result: BenchFlashResult,
  ): Promise<void> {
    const refusals: unknown[] = [];
    for (const record of records) {
      await record.finish(result).catch((error: unknown) => refusals.push(error));
    }

    if (refusals.length > 0) {
      throw new ResultNotRecorded(result);
    }
  }

  // The release and settings are on the unit whatever its network does, and a page closed during
  // the wait must not leave a row started.
  private async withNetwork(result: BenchFlashResult): Promise<BenchFlashResult> {
    const { network, onStage } = this.parts;
    const unit = result.outcome === "succeeded" ? result.unit : undefined;
    if (network === undefined || unit === undefined) {
      return result;
    }

    onStage("joining");
    return { outcome: "succeeded", unit: { ...unit, wifi: await network.run() } };
  }

  // A start the platform refuses ends the rows already started, and nothing is written.
  private async startRecords() {
    const started: BenchFlashRecord[] = [];

    try {
      for (const record of this.parts.records) {
        await record.start();
        started.push(record);
      }
    } catch (error) {
      await BenchFlash.finish(started, RECORD_REFUSED).catch(() => undefined);
      throw error;
    }
  }

  private async attempt(): Promise<BenchFlashResult> {
    try {
      const plan = this.plan();
      const chipMac = await this.writeChecked(plan);
      const report = await this.awaitRestart(chipMac);

      return await this.checkUnit(report);
    } catch (error) {
      if (error instanceof FlashStopped) {
        return { outcome: "failed", failure: error.failure };
      }
      throw error;
    }
  }

  private plan(): FlashPlan {
    const { release, settings, spec } = this.parts;
    const perUnit = settings === undefined ? [] : [settings];

    try {
      return "keeps" in release
        ? FlashPlan.optionalOnly(spec.family, perUnit)
        : release.planWith(perUnit);
    } catch (error) {
      if (error instanceof FlashRefusedError) {
        throw new FlashStopped({ step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} });
      }
      throw error;
    }
  }

  /** Resolves to the MAC of the chip that was written. */
  private async writeChecked(plan: FlashPlan): Promise<string> {
    const { bootloader, onStage, release } = this.parts;

    try {
      onStage("connecting");
      const chipMac = await this.checkBootloaderUnit();

      // A settings image alone keeps the unit's table; there is no release table to compare.
      if (!("keeps" in release)) {
        await this.checkPartitionTable(plan, release);
      }

      onStage("writing");
      await bootloader.write(plan, this.parts.onProgress).catch(() => {
        throw new FlashStopped({ step: "write", code: "FLASH_WRITE_FAILED", values: {} });
      });

      onStage("verifying");
      await this.verify(plan);
      return chipMac;
    } finally {
      // A refusal resets the unit out too, so it boots the firmware it already had.
      await bootloader.leave().catch(() => undefined);
      await bootloader.close();
    }
  }

  /**
   * A device registered under a serial that is no address takes a release, as whoever started the
   * flash named the unit, but never the credentials a settings image holds. Its unit is held to the
   * address it gave before, and must not be another device's.
   */
  private async checkBootloaderUnit(): Promise<string> {
    const { bootloader, spec, deviceSerial, settings } = this.parts;

    const unit = await bootloader.connect().catch(() => {
      throw new FlashStopped({ step: "connect", code: "BOOTLOADER_NO_ANSWER", values: {} });
    });

    if (unit.chip !== spec.chip) {
      throw new FlashStopped({
        step: "connect",
        code: "WRONG_CHIP",
        values: { expected: spec.chip, reported: unit.chip },
      });
    }

    const identity = identifyUnit(unit.mac, deviceSerial, spec.family);
    if (identity.kind === "mismatch") {
      throw new FlashStopped({
        step: "check_unit",
        code: "UNIT_MISMATCH",
        values: { deviceSerial, reportedSerial: unit.mac },
      });
    }

    const holdsCredentials = settings !== undefined;
    if (identity.kind === "uncomparable" && holdsCredentials) {
      throw new FlashStopped({
        step: "check_unit",
        code: "UNIT_NOT_COMPARABLE",
        values: { deviceSerial },
      });
    }

    this.checkSameUnit(unit.mac);
    if (identity.kind === "uncomparable") {
      await this.checkNoOtherDevice(unit.mac);
    }

    return unit.mac;
  }

  private checkSameUnit(chipMac: string): void {
    const { spec, unitSerial } = this.parts;
    if (unitSerial === undefined) {
      return;
    }

    if (identifyUnit(chipMac, unitSerial, spec.family).kind === "mismatch") {
      throw new FlashStopped({
        step: "check_unit",
        code: "UNIT_SWAPPED",
        values: { expectedSerial: unitSerial, reportedSerial: chipMac },
      });
    }
  }

  private async checkNoOtherDevice(chipMac: string): Promise<void> {
    const { deviceSerial, otherDeviceOf } = this.parts;

    const other = await otherDeviceOf(chipMac).catch(() => {
      throw new FlashStopped({
        step: "check_unit",
        code: "UNIT_LOOKUP_FAILED",
        values: { deviceSerial, reportedSerial: chipMac },
      });
    });

    if (other !== null) {
      throw new FlashStopped({
        step: "check_unit",
        code: "UNIT_IS_OTHER_DEVICE",
        values: { deviceName: other.name ?? other.serialNumber, reportedSerial: chipMac },
      });
    }
  }

  /**
   * A different table can move the settings partition the flash must leave alone. A blank unit's
   * table region is erased, so it holds no settings to keep.
   */
  private async checkPartitionTable(plan: FlashPlan, release: CheckedRelease): Promise<void> {
    const table = plan.images.find((image) => image.offset === PARTITION_TABLE_OFFSET);
    if (table === undefined) {
      throw new FlashStopped({ step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} });
    }

    const onUnit = await this.parts.bootloader
      .regionMd5(PARTITION_TABLE_OFFSET, table.data.length)
      .catch(() => {
        throw new FlashStopped({
          step: "check_partition_table",
          code: "BOOTLOADER_NO_ANSWER",
          values: {},
        });
      });

    const isSameTable = onUnit === Md5.hex(table.data);
    const isBlank = onUnit === Md5.hex(new Uint8Array(table.data.length).fill(0xff));
    if (!isSameTable && !isBlank) {
      throw new FlashStopped({
        step: "check_partition_table",
        code: "PARTITION_TABLE_MISMATCH",
        values: {},
      });
    }

    // The boot ROM said the flash is empty, and this table says a release was here before.
    if (release.isForBlankUnit && !isBlank) {
      throw new FlashStopped({
        step: "check_storage",
        code: "UNIT_STORAGE_UNKNOWN",
        values: { version: release.version },
      });
    }
  }

  private async verify(plan: FlashPlan): Promise<void> {
    for (const image of plan.images) {
      const padded = padToWord(image.data);

      const onUnit = await this.parts.bootloader
        .regionMd5(image.offset, padded.length)
        .catch(() => {
          throw new FlashStopped({ step: "verify", code: "BOOTLOADER_NO_ANSWER", values: {} });
        });

      if (onUnit !== Md5.hex(padded)) {
        throw new FlashStopped({
          step: "verify",
          code: "FLASH_VERIFY_MISMATCH",
          values: { file: image.name },
        });
      }
    }
  }

  private async awaitRestart(chipMac: string): Promise<RestartReport> {
    const { restart, release, onStage, now = Date.now } = this.parts;
    const expected = "keeps" in release ? release.keeps : release.version;

    onStage("restarting");
    const report = await restart
      .awaitReport(now() + RESTART_WAIT_SECONDS * 1000, chipMac)
      .catch((): RestartReport => ({ printed: "" }));

    if (report.otherSerial !== undefined) {
      throw this.answeredByOther(chipMac, report.otherSerial);
    }

    if (report.version === undefined) {
      throw new FlashStopped({
        step: "restart",
        code: "RESTART_TIMEOUT",
        values: { seconds: RESTART_WAIT_SECONDS },
        ...this.deviceMessage(report.printed),
      });
    }

    if (!isSameFirmwareVersion(report.version, expected)) {
      throw new FlashStopped({
        step: "restart",
        code: "RESTART_VERSION_MISMATCH",
        values: { expected, reported: report.version },
        ...this.deviceMessage(report.printed),
      });
    }

    return report;
  }

  /** A typed serial is no address to hold the other unit's against, so the written chip's is given. */
  private answeredByOther(chipMac: string, reportedSerial: string): FlashStopped {
    const { deviceSerial, spec } = this.parts;
    return isComparableSerial(deviceSerial, spec.family)
      ? new FlashStopped({
          step: "restart",
          code: "UNIT_MISMATCH",
          values: { deviceSerial, reportedSerial },
        })
      : new FlashStopped({
          step: "restart",
          code: "UNIT_SWAPPED",
          values: { expectedSerial: chipMac, reportedSerial },
        });
  }

  /** The network goes before the message is cut, so no part of it is left at the end. */
  private deviceMessage(printed: string): Pick<BenchFlashFailure, "deviceMessage"> {
    const message = this.withoutNetwork(printed).trim().slice(0, MAX_DEVICE_MESSAGE_LENGTH);
    return message === "" ? {} : { deviceMessage: message };
  }

  /** A unit flashed without settings joins a network the page was never told the name of. */
  private withoutNetwork(printed: string): string {
    const { spec, networkName } = this.parts;
    const masked = spec.family === "ambyte" ? BenchFlash.withNetworkLinesMasked(printed) : printed;

    const known = networkName?.trim() ?? "";
    return known === "" ? masked : masked.replaceAll(known, NETWORK_NAME_MASK);
  }

  private static withNetworkLinesMasked(printed: string): string {
    const unnamed = AMBYTE_NETWORK_LINES.reduce(
      (text, line) => text.replace(line, `$1${NETWORK_NAME_MASK}`),
      printed,
    );

    return AMBYTE_ACCESS_POINT_LINES.reduce(
      (text, line) => text.replace(line, `$1${ACCESS_POINT_MASK}`),
      unnamed,
    );
  }

  private async checkUnit(report: RestartReport): Promise<BenchFlashResult> {
    const { check } = this.parts;
    if (check === undefined) {
      return { outcome: "succeeded" };
    }

    const checked = await check.run(report);
    return checked.outcome === "passed"
      ? { outcome: "succeeded", unit: checked.unit }
      : { outcome: "failed", failure: checked.failure };
  }
}
