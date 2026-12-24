import { isSameFirmwareVersion } from "@/util/firmware-family";

import { serialsMatch } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { MAX_DEVICE_MESSAGE_LENGTH } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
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

/** Where a flash stopped, as the device action record keeps it. */
export const BENCH_FLASH_STEPS = [
  "download",
  "connect",
  "check_unit",
  "check_partition_table",
  "write",
  "verify",
  "restart",
  "check_identity",
  "record",
  "issue",
] as const;

export type BenchFlashStep = (typeof BENCH_FLASH_STEPS)[number];

export type BenchFlashStage =
  | "downloading"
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

/** A row of the action record: started before anything is downloaded or written, finished once. */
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
}

export interface UnitRestart {
  awaitReport(deadline: number): Promise<RestartReport>;
}

/** A release's images; an image without a SHA-256 is one the release publishes no digest for. */
export interface BenchFlashManifest {
  version: string;
  files: readonly { file: string; offset: number; sha256?: string }[];
}

export interface BenchFlashRelease {
  manifest: BenchFlashManifest;
  download(file: string): Promise<Uint8Array<ArrayBuffer>>;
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

export interface BenchFlashParts {
  spec: FlashFamilySpec;
  deviceSerial: string;
  release: BenchFlashRelease | KeptRelease;
  /** A per-unit image written in the same session, such as an Ambyte's settings image. */
  settings?: FlashImage;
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

class FlashStopped extends Error {
  constructor(readonly failure: BenchFlashFailure) {
    super(failure.code);
    this.name = "FlashStopped";
  }
}

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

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

const asDeviceMessage = (printed: string) => {
  const message = printed.trim().slice(0, MAX_DEVICE_MESSAGE_LENGTH);
  return message === "" ? {} : { deviceMessage: message };
};

/**
 * One flash of one release onto one registered unit at a bench, with any per-unit image, or of
 * per-unit images alone over the release it runs. Every check that can refuse runs before the
 * first write, and every way it stops finishes each row as failed with the step and the reason,
 * so no row is left started by something the page detected.
 */
export class BenchFlash {
  constructor(private readonly parts: BenchFlashParts) {}

  async run(): Promise<BenchFlashResult> {
    await this.startRecords();

    const result = await this.attempt();

    for (const record of this.parts.records) {
      await record.finish(result);
    }
    return this.withNetwork(result);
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
      for (const record of started) {
        await record.finish(RECORD_REFUSED);
      }
      throw error;
    }
  }

  private async attempt(): Promise<BenchFlashResult> {
    try {
      const plan = await this.plan();
      await this.writeChecked(plan);
      const report = await this.awaitRestart();

      return await this.checkUnit(report);
    } catch (error) {
      if (error instanceof FlashStopped) {
        return { outcome: "failed", failure: error.failure };
      }
      throw error;
    }
  }

  private async plan(): Promise<FlashPlan> {
    const { release, settings, spec } = this.parts;

    if ("keeps" in release) {
      return this.refusedAsLayout(() =>
        FlashPlan.optionalOnly(spec.family, settings === undefined ? [] : [settings]),
      );
    }

    const images = await this.download(release);
    return this.refusedAsLayout(() =>
      FlashPlan.for(spec.family, settings === undefined ? images : [...images, settings]),
    );
  }

  private refusedAsLayout(build: () => FlashPlan): FlashPlan {
    try {
      return build();
    } catch (error) {
      if (error instanceof FlashRefusedError) {
        throw new FlashStopped({ step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} });
      }
      throw error;
    }
  }

  private async download(release: BenchFlashRelease): Promise<FlashImage[]> {
    this.parts.onStage("downloading");
    const images: FlashImage[] = [];

    for (const entry of release.manifest.files) {
      const data = await release.download(entry.file).catch(() => {
        throw new FlashStopped({
          step: "download",
          code: "RELEASE_DOWNLOAD_FAILED",
          values: { file: entry.file },
        });
      });

      const isDigestWrong =
        entry.sha256 !== undefined &&
        hex(await crypto.subtle.digest("SHA-256", data)) !== entry.sha256;
      if (isDigestWrong) {
        throw new FlashStopped({
          step: "download",
          code: "IMAGE_DIGEST_MISMATCH",
          values: { file: entry.file },
        });
      }

      images.push({ name: entry.file, offset: entry.offset, data });
    }

    return images;
  }

  private async writeChecked(plan: FlashPlan): Promise<void> {
    const { bootloader, onStage } = this.parts;

    try {
      onStage("connecting");
      await this.checkBootloaderUnit();

      // A settings image alone keeps the unit's table; there is no release table to compare.
      const writesRelease = !("keeps" in this.parts.release);
      if (writesRelease) {
        await this.checkPartitionTable(plan);
      }

      onStage("writing");
      await bootloader.write(plan, this.parts.onProgress).catch(() => {
        throw new FlashStopped({ step: "write", code: "FLASH_WRITE_FAILED", values: {} });
      });

      onStage("verifying");
      await this.verify(plan);
    } finally {
      // A refusal resets the unit out too, so it boots the firmware it already had.
      await bootloader.leave().catch(() => undefined);
      await bootloader.close();
    }
  }

  private async checkBootloaderUnit(): Promise<void> {
    const { bootloader, spec, deviceSerial } = this.parts;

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

    if (!serialsMatch(unit.mac, deviceSerial, spec.family)) {
      throw new FlashStopped({
        step: "check_unit",
        code: "UNIT_MISMATCH",
        values: { deviceSerial, reportedSerial: unit.mac },
      });
    }
  }

  /**
   * A different table can move the settings partition the flash must leave alone. A blank unit's
   * table region is erased, so it holds no settings to keep.
   */
  private async checkPartitionTable(plan: FlashPlan): Promise<void> {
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

  private async awaitRestart(): Promise<RestartReport> {
    const { restart, release, onStage, now = Date.now } = this.parts;
    const expected = "keeps" in release ? release.keeps : release.manifest.version;

    onStage("restarting");
    const report = await restart
      .awaitReport(now() + RESTART_WAIT_SECONDS * 1000)
      .catch((): RestartReport => ({ printed: "" }));

    if (report.version === undefined) {
      throw new FlashStopped({
        step: "restart",
        code: "RESTART_TIMEOUT",
        values: { seconds: RESTART_WAIT_SECONDS },
        ...asDeviceMessage(report.printed),
      });
    }

    if (!isSameFirmwareVersion(report.version, expected)) {
      throw new FlashStopped({
        step: "restart",
        code: "RESTART_VERSION_MISMATCH",
        values: { expected, reported: report.version },
        ...asDeviceMessage(report.printed),
      });
    }

    return report;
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
