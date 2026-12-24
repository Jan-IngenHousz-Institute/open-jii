import { isSameFirmwareVersion } from "@/util/firmware-family";

import { serialsMatch } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { MAX_DEVICE_MESSAGE_LENGTH } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { ReasonCode, ReasonCodeDetails } from "@repo/api/shared/errors";
import type {
  AmbitManifest,
  FlashBootloader,
  FlashFamilySpec,
  FlashImage,
  FlashProgress,
} from "@repo/iot";
import { FlashPlan, FlashRefusedError, Md5 } from "@repo/iot";

/** Where a flash stopped, as the device action record keeps it. */
export const BENCH_FLASH_STEPS = [
  "download",
  "connect",
  "check_unit",
  "check_partition_table",
  "write",
  "verify",
  "restart",
] as const;

export type BenchFlashStep = (typeof BENCH_FLASH_STEPS)[number];

export type BenchFlashStage = "downloading" | "connecting" | "writing" | "verifying" | "restarting";

export type BenchFlashFailure = {
  [Code in ReasonCode]: {
    step: BenchFlashStep;
    code: Code;
    values: ReasonCodeDetails<Code>;
    deviceMessage?: string;
  };
}[ReasonCode];

export type BenchFlashResult =
  | { outcome: "succeeded" }
  | { outcome: "failed"; failure: BenchFlashFailure };

/** The flash row: started before anything is downloaded or written, finished once. */
export interface BenchFlashRecord {
  start(): Promise<void>;
  finish(result: BenchFlashResult): Promise<void>;
}

export interface RestartReport {
  /** The version the restarted unit reported, absent when it said nothing by the deadline. */
  version?: string;
  /** What the unit printed on the port after it restarted. */
  printed: string;
}

export interface UnitRestart {
  awaitReport(deadline: number): Promise<RestartReport>;
}

export interface BenchFlashRelease {
  manifest: AmbitManifest;
  download(file: string): Promise<Uint8Array<ArrayBuffer>>;
}

export interface BenchFlashParts {
  spec: FlashFamilySpec;
  deviceSerial: string;
  release: BenchFlashRelease;
  bootloader: FlashBootloader;
  record: BenchFlashRecord;
  restart: UnitRestart;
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

const asDeviceMessage = (printed: string) => {
  const message = printed.trim().slice(0, MAX_DEVICE_MESSAGE_LENGTH);
  return message === "" ? {} : { deviceMessage: message };
};

/**
 * One flash of one release onto one registered unit at a bench. Every check that can refuse
 * runs before the first write, and every way it stops finishes the flash row as failed with
 * the step and the reason, so no row is left started by something the page detected.
 */
export class BenchFlash {
  constructor(private readonly parts: BenchFlashParts) {}

  async run(): Promise<BenchFlashResult> {
    await this.parts.record.start();

    const result = await this.attempt();

    await this.parts.record.finish(result);
    return result;
  }

  private async attempt(): Promise<BenchFlashResult> {
    try {
      const plan = await this.download();
      await this.writeChecked(plan);
      await this.awaitRestart();

      return { outcome: "succeeded" };
    } catch (error) {
      if (error instanceof FlashStopped) {
        return { outcome: "failed", failure: error.failure };
      }
      throw error;
    }
  }

  private async download(): Promise<FlashPlan> {
    this.parts.onStage("downloading");
    const images: FlashImage[] = [];

    for (const entry of this.parts.release.manifest.files) {
      const data = await this.parts.release.download(entry.file).catch(() => {
        throw new FlashStopped({
          step: "download",
          code: "RELEASE_DOWNLOAD_FAILED",
          values: { file: entry.file },
        });
      });

      const digest = hex(await crypto.subtle.digest("SHA-256", data));
      if (digest !== entry.sha256) {
        throw new FlashStopped({
          step: "download",
          code: "IMAGE_DIGEST_MISMATCH",
          values: { file: entry.file },
        });
      }

      images.push({ name: entry.file, offset: entry.offset, data });
    }

    try {
      return FlashPlan.for(this.parts.spec.family, images);
    } catch (error) {
      if (error instanceof FlashRefusedError) {
        throw new FlashStopped({ step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} });
      }
      throw error;
    }
  }

  private async writeChecked(plan: FlashPlan): Promise<void> {
    const { bootloader, onStage } = this.parts;

    try {
      onStage("connecting");
      await this.checkUnit();
      await this.checkPartitionTable(plan);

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

  private async checkUnit(): Promise<void> {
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

  private async awaitRestart(): Promise<void> {
    const { restart, release, onStage, now = Date.now } = this.parts;
    const expected = release.manifest.version;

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
  }
}
