import { describe, expect, it } from "vitest";

import { zReportedDeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { BootloaderUnit, FlashBootloader, FlashPlan, FlashProgress } from "@repo/iot";
import { AmbitManifest, FLASH_FAMILY_SPECS, Md5 } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { BenchFlash, RESTART_WAIT_SECONDS } from "./bench-flash";
import type { BenchFlashResult, BenchFlashStage, RestartReport, UnitRestart } from "./bench-flash";
import { SerialUnitRestart } from "./serial-unit-restart";

const DEVICE_SERIAL = "94A9901C2B3D";
const UNIT_MAC = "94:a9:90:1c:2b:3d";

const image = (...values: number[]) => new Uint8Array(values);

/** A tiny Ambit release: four images with their real SHA-256 in a manifest. */
const RELEASE_FILES: Record<string, { offset: string; data: Uint8Array<ArrayBuffer> }> = {
  "bootloader.bin": { offset: "0x0", data: image(0xe9, 0x03, 0x02, 0x1f, 0x10) },
  "partitions.bin": { offset: "0x8000", data: image(0xaa, 0x50, 0x01, 0x02) },
  "boot_app0.bin": { offset: "0xe000", data: image(0xff, 0xff, 0xff, 0xff) },
  "ambit-fw-v1.4.0.bin": { offset: "0x10000", data: image(0xe9, 0x04, 0x02, 0x20, 0x11, 0x12) },
};

const PARTITION_TABLE = image(0xaa, 0x50, 0x01, 0x02);

async function sha256(data: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function manifestJson(released: typeof RELEASE_FILES) {
  const flash = await Promise.all(
    Object.entries(released).map(async ([file, { offset, data }]) => ({
      file,
      offset,
      size: data.length,
      sha256: await sha256(data),
    })),
  );

  return { name: "ambit-iot", version: "1.4.0", chip: "esp32c3", flash };
}

/** Answers the bootloader exchanges a flash sends, over a flash memory it keeps itself. */
class FakeAmbitBootloader implements FlashBootloader {
  readonly calls: string[] = [];
  readonly memory = new Map<number, Uint8Array>();
  unit: BootloaderUnit = { chip: "ESP32-C3", mac: UNIT_MAC };
  isSilent = false;
  corruptsAt: number | undefined;

  constructor(partitionTable: Uint8Array) {
    this.memory.set(0x8000, partitionTable);
  }

  connect(): Promise<BootloaderUnit> {
    this.calls.push("connect");
    return this.isSilent
      ? Promise.reject(new Error("Failed to connect with the device"))
      : Promise.resolve(this.unit);
  }

  regionMd5(offset: number, size: number): Promise<string> {
    this.calls.push(`md5 ${offset.toString(16)}`);
    const region = new Uint8Array(size).fill(0xff);
    region.set((this.memory.get(offset) ?? new Uint8Array()).subarray(0, size));
    return Promise.resolve(Md5.hex(region));
  }

  write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void): Promise<void> {
    this.calls.push(`write ${plan.images.map((entry) => entry.offset.toString(16)).join(",")}`);

    for (const entry of plan.images) {
      const written = Uint8Array.from(entry.data);
      if (entry.offset === this.corruptsAt) {
        written[0] ^= 0xff;
      }
      this.memory.set(entry.offset, written);
      onProgress({ image: entry.name, written: written.length, total: written.length });
    }

    return Promise.resolve();
  }

  leave(): Promise<void> {
    this.calls.push("leave");
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.calls.push("close");
    return Promise.resolve();
  }
}

interface Session {
  /** The images the manifest lists, when they differ from the ones downloaded. */
  released?: typeof RELEASE_FILES;
  bootloader?: FakeAmbitBootloader;
  files?: typeof RELEASE_FILES;
  report?: RestartReport;
  restart?: UnitRestart;
}

async function flashOnce({
  bootloader,
  files = RELEASE_FILES,
  released = RELEASE_FILES,
  report,
  restart,
}: Session = {}) {
  const unit = bootloader ?? new FakeAmbitBootloader(PARTITION_TABLE);
  const manifest = AmbitManifest.parse(await manifestJson(released));
  const record: string[] = [];
  const finished: BenchFlashResult[] = [];
  const stages: BenchFlashStage[] = [];
  const deadlines: number[] = [];

  const result = await new BenchFlash({
    spec: FLASH_FAMILY_SPECS.ambit,
    deviceSerial: DEVICE_SERIAL,
    release: {
      manifest,
      download: (file) => {
        const entry = new Map(Object.entries(files)).get(file);
        return entry === undefined ? Promise.reject(new Error("404")) : Promise.resolve(entry.data);
      },
    },
    bootloader: unit,
    record: {
      start: () => {
        record.push("start");
        return Promise.resolve();
      },
      finish: (outcome) => {
        record.push("finish");
        finished.push(outcome);
        return Promise.resolve();
      },
    },
    restart: restart ?? {
      awaitReport: (deadline) => {
        deadlines.push(deadline);
        return Promise.resolve(report ?? { version: "1.4.0", printed: "Ambit Ready FW:1.4.0" });
      },
    },
    onStage: (stage) => stages.push(stage),
    onProgress: () => undefined,
    now: () => 1_000,
  }).run();

  return { result, record, finished, stages, deadlines, unit };
}

/** The row's failure, checked against the contract the finish route enforces. */
function failureOf(result: BenchFlashResult) {
  expect(result.outcome).toBe("failed");
  return result.outcome === "failed" ? zReportedDeviceActionFailure.parse(result.failure) : null;
}

describe("BenchFlash", () => {
  it("writes the four regions, checks them back and succeeds once the unit reports the manifest's version", async () => {
    const { result, record, finished, stages, unit } = await flashOnce();

    expect(result).toEqual({ outcome: "succeeded" });
    expect(record).toEqual(["start", "finish"]);
    expect(finished).toEqual([{ outcome: "succeeded" }]);
    expect(stages).toEqual(["downloading", "connecting", "writing", "verifying", "restarting"]);
    expect(unit.calls).toEqual([
      "connect",
      "md5 8000",
      "write 0,8000,e000,10000",
      "md5 0",
      "md5 8000",
      "md5 e000",
      "md5 10000",
      "leave",
      "close",
    ]);
  });

  it("refuses another unit and leaves it untouched", async () => {
    const bootloader = new FakeAmbitBootloader(PARTITION_TABLE);
    bootloader.unit = { chip: "ESP32-C3", mac: "94:a9:90:1c:2b:3e" };

    const { result, finished, unit } = await flashOnce({ bootloader });

    expect(failureOf(result)).toEqual({
      step: "check_unit",
      code: "UNIT_MISMATCH",
      values: { deviceSerial: DEVICE_SERIAL, reportedSerial: "94:a9:90:1c:2b:3e" },
    });
    expect(finished).toHaveLength(1);
    expect(unit.calls.some((call) => call.startsWith("write"))).toBe(false);
    expect(unit.calls.slice(-2)).toEqual(["leave", "close"]);
  });

  it("refuses a unit whose partition table differs from the release's", async () => {
    const bootloader = new FakeAmbitBootloader(image(0xaa, 0x50, 0x01, 0x03));

    const { result, unit } = await flashOnce({ bootloader });

    expect(failureOf(result)).toEqual({
      step: "check_partition_table",
      code: "PARTITION_TABLE_MISMATCH",
      values: {},
    });
    expect(unit.calls.some((call) => call.startsWith("write"))).toBe(false);
  });

  it("flashes a blank unit, whose erased table region holds no settings to keep", async () => {
    const bootloader = new FakeAmbitBootloader(new Uint8Array());

    const { result, unit } = await flashOnce({ bootloader });

    expect(result).toEqual({ outcome: "succeeded" });
    expect(unit.calls).toContain("write 0,8000,e000,10000");
  });

  it("refuses an image whose digest differs from the manifest before touching the unit", async () => {
    const files = {
      ...RELEASE_FILES,
      "ambit-fw-v1.4.0.bin": { offset: "0x10000", data: image(0xe9, 0x04, 0x02, 0x20, 0x11, 0x13) },
    };

    const { result, record, unit } = await flashOnce({ files });

    expect(failureOf(result)).toEqual({
      step: "download",
      code: "IMAGE_DIGEST_MISMATCH",
      values: { file: "ambit-fw-v1.4.0.bin" },
    });
    expect(record).toEqual(["start", "finish"]);
    expect(unit.calls).toEqual([]);
  });

  it("stops at the download when the release lacks an image its manifest lists", async () => {
    const files = Object.fromEntries(
      Object.entries(RELEASE_FILES).filter(([name]) => name !== "boot_app0.bin"),
    );

    const { result } = await flashOnce({ files });

    expect(failureOf(result)).toEqual({
      step: "download",
      code: "RELEASE_DOWNLOAD_FAILED",
      values: { file: "boot_app0.bin" },
    });
  });

  it("refuses a release whose partition table would reach the settings partition", async () => {
    const files = {
      ...RELEASE_FILES,
      "partitions.bin": { offset: "0x8000", data: new Uint8Array(0x1001).fill(0xaa) },
    };

    const { result, unit } = await flashOnce({ files, released: files });

    expect(failureOf(result)).toEqual({
      step: "download",
      code: "RELEASE_LAYOUT_REFUSED",
      values: {},
    });
    expect(unit.calls).toEqual([]);
  });

  it("refuses a unit with another chip", async () => {
    const bootloader = new FakeAmbitBootloader(PARTITION_TABLE);
    bootloader.unit = { chip: "ESP32-S3", mac: UNIT_MAC };

    const { result } = await flashOnce({ bootloader });

    expect(failureOf(result)).toEqual({
      step: "connect",
      code: "WRONG_CHIP",
      values: { expected: "ESP32-C3", reported: "ESP32-S3" },
    });
  });

  it("stops at the connect when the bootloader does not answer", async () => {
    const bootloader = new FakeAmbitBootloader(PARTITION_TABLE);
    bootloader.isSilent = true;

    const { result, unit } = await flashOnce({ bootloader });

    expect(failureOf(result)).toEqual({
      step: "connect",
      code: "BOOTLOADER_NO_ANSWER",
      values: {},
    });
    expect(unit.calls).toEqual(["connect", "leave", "close"]);
  });

  it("fails the verify when a region reads back differently", async () => {
    const bootloader = new FakeAmbitBootloader(PARTITION_TABLE);
    bootloader.corruptsAt = 0x10000;

    const { result } = await flashOnce({ bootloader });

    expect(failureOf(result)).toEqual({
      step: "verify",
      code: "FLASH_VERIFY_MISMATCH",
      values: { file: "ambit-fw-v1.4.0.bin" },
    });
  });

  it("fails when the restarted unit reports another version, keeping what it printed", async () => {
    const { result } = await flashOnce({
      report: { version: "1.3.2", printed: "NEW AmbitV003 Ready FW:1.3.2" },
    });

    expect(failureOf(result)).toEqual({
      step: "restart",
      code: "RESTART_VERSION_MISMATCH",
      values: { expected: "1.4.0", reported: "1.3.2" },
      deviceMessage: "NEW AmbitV003 Ready FW:1.3.2",
    });
  });

  it("fails when the restarted unit says nothing within 180 seconds", async () => {
    const { result, deadlines } = await flashOnce({
      report: { printed: "ESP-ROM:esp32c3-api1-20210207\nwaiting for download\n" },
    });

    expect(deadlines).toEqual([1_000 + RESTART_WAIT_SECONDS * 1000]);
    expect(failureOf(result)).toEqual({
      step: "restart",
      code: "RESTART_TIMEOUT",
      values: { seconds: 180 },
      deviceMessage: "ESP-ROM:esp32c3-api1-20210207\nwaiting for download",
    });
  });

  it("never finishes the row on the answer of another Ambit granted before the flash", async () => {
    const serialPort = (): SerialPort => ({
      readable: null,
      writable: null,
      open: () => Promise.resolve(),
      close: () => Promise.resolve(),
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      setSignals: () => Promise.resolve(),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    const flashed = serialPort();
    const other = serialPort();
    let clock = 0;
    // The flashed unit never comes back; the other one runs the release's version.
    const restart = new SerialUnitRestart(flashed, [flashed, other], () => undefined, {
      read: (candidate) =>
        Promise.resolve(candidate === other ? { version: "1.4.0", printed: "" } : undefined),
      grantedPorts: () => Promise.resolve([other]),
      pause: (ms) => {
        clock += ms;
        return Promise.resolve();
      },
      now: () => clock,
    });

    const { result } = await flashOnce({ restart });

    expect(failureOf(result)).toEqual({
      step: "restart",
      code: "RESTART_TIMEOUT",
      values: { seconds: 180 },
    });
  });

  it("records no device message when the unit printed nothing", async () => {
    const { result } = await flashOnce({ report: { printed: "  " } });

    expect(failureOf(result)).not.toHaveProperty("deviceMessage");
  });
});
