import { FakeAmbitBootloader } from "@/test/fake-ambit-bootloader";
import { describe, expect, it } from "vitest";

import { zReportedDeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { FlashImage } from "@repo/iot";
import { AmbitManifest, AmbyteFlashBundle, FLASH_FAMILY_SPECS } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import type { AmbyteUnitReport } from "./ambyte-unit-check";
import type { AmbyteWifiOutcome } from "./ambyte-wifi-check";
import { BenchFlash, RESTART_WAIT_SECONDS } from "./bench-flash";
import type {
  BenchFlashFailure,
  BenchFlashRecord,
  BenchFlashRelease,
  BenchFlashResult,
  BenchFlashStage,
  KeptRelease,
  RestartReport,
  UnitCheck,
  UnitNetworkCheck,
  UnitRestart,
} from "./bench-flash";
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
    records: [
      {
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
    ],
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

/** A tiny Ambyte bundle at the firmware's partition offsets; the bundle names no digests. */
const AMBYTE_FILES: Record<string, { offset: string; data: Uint8Array<ArrayBuffer> }> = {
  "bootloader/bootloader.bin": { offset: "0x0", data: image(0xe9, 0x05, 0x02, 0x2f) },
  "partition_table/partition-table.bin": { offset: "0x8000", data: image(0xaa, 0x50, 0x03) },
  "ota_data_initial.bin": { offset: "0xf000", data: image(0xff, 0xff, 0xff, 0xff) },
  "ambyte-iot.bin": { offset: "0x20000", data: image(0xe9, 0x06, 0x02, 0x30, 0x13) },
};

const AMBYTE_TABLE = image(0xaa, 0x50, 0x03);
const AMBYTE_MAC = "94:a9:90:1c:2b:3d";

const SETTINGS: FlashImage = { name: "settings", offset: 0x9000, data: image(0x4e, 0x56, 0x53) };

function ambyteRelease(): BenchFlashRelease {
  const flashFiles = Object.fromEntries(
    Object.entries(AMBYTE_FILES).map(([file, { offset }]) => [offset, file]),
  );

  return {
    manifest: AmbyteFlashBundle.parse({ flash_files: flashFiles }, "2.3.0"),
    download: (file) => {
      const entry = new Map(Object.entries(AMBYTE_FILES)).get(file);
      return entry === undefined
        ? Promise.reject(new Error("missing"))
        : Promise.resolve(entry.data);
    },
  };
}

function rowOf(name: string, log: string[]): BenchFlashRecord {
  return {
    start: () => {
      log.push(`${name} start`);
      return Promise.resolve();
    },
    finish: (result) => {
      log.push(`${name} ${result.outcome}`);
      return Promise.resolve();
    },
  };
}

interface AmbyteSession {
  release?: BenchFlashRelease | KeptRelease;
  report?: RestartReport;
  check?: UnitCheck;
  /** What the unit's network check ends with; asked of no unit when absent. */
  wifi?: AmbyteWifiOutcome;
}

async function flashAmbyte({
  release = ambyteRelease(),
  report = { version: "2.3.0", printed: "" },
  check,
  wifi,
}: AmbyteSession = {}) {
  const unit = new FakeAmbitBootloader(AMBYTE_TABLE);
  unit.unit = { chip: "ESP32-S3", mac: AMBYTE_MAC };
  const rows: string[] = [];
  const stages: BenchFlashStage[] = [];
  const network: UnitNetworkCheck | undefined = wifi && {
    run: () => {
      rows.push("network asked");
      return Promise.resolve(wifi);
    },
  };

  const result = await new BenchFlash({
    spec: FLASH_FAMILY_SPECS.ambyte,
    deviceSerial: DEVICE_SERIAL,
    release,
    settings: SETTINGS,
    bootloader: unit,
    records: [rowOf("credentials", rows), rowOf("flash", rows)],
    restart: { awaitReport: () => Promise.resolve(report) },
    check,
    network,
    onStage: (stage) => stages.push(stage),
    onProgress: () => undefined,
    now: () => 1_000,
  }).run();

  return { result, rows, stages, unit };
}

const UNIT_REPORT: AmbyteUnitReport = {
  firmware: "2.3.0",
  schedule: { source: null, sha256: null, workbookVersionId: null, scriptVersion: null },
  clock: { outcome: "unknown" },
  wifi: { outcome: "notChecked" },
};

const OTHER_THING: BenchFlashFailure = {
  step: "check_identity",
  code: "THING_NAME_MISMATCH",
  values: { expected: "ambyte-A", reported: "ambyte-B" },
};

const passingCheck: UnitCheck = {
  run: () => Promise.resolve({ outcome: "passed", unit: UNIT_REPORT }),
};
const failingCheck: UnitCheck = {
  run: () => Promise.resolve({ outcome: "failed", failure: OTHER_THING }),
};

describe("BenchFlash for an Ambyte", () => {
  it("writes the release and the settings image in one session, and finishes every row", async () => {
    const { result, rows, unit } = await flashAmbyte();

    expect(result).toEqual({ outcome: "succeeded" });
    expect(unit.calls).toContain("write 0,8000,9000,f000,20000");
    expect(unit.memory.get(0x9000)).toEqual(SETTINGS.data);
    expect(rows).toEqual([
      "credentials start",
      "flash start",
      "credentials succeeded",
      "flash succeeded",
    ]);
  });

  it("writes the settings image alone over the running release, without its partition table", async () => {
    const { result, unit } = await flashAmbyte({
      release: { keeps: "2.2.0" },
      report: { version: "2.2.0", printed: "" },
    });

    expect(result).toEqual({ outcome: "succeeded" });
    expect(unit.calls).toEqual(["connect", "write 9000", "md5 9000", "leave", "close"]);
  });

  it("fails a settings write when the unit comes back on another release", async () => {
    const { result } = await flashAmbyte({
      release: { keeps: "2.2.0" },
      report: { version: "2.3.0", printed: "" },
    });

    expect(failureOf(result)).toEqual({
      step: "restart",
      code: "RESTART_VERSION_MISMATCH",
      values: { expected: "2.2.0", reported: "2.3.0" },
    });
  });

  it("fails the rows already started when a later start is refused, and writes nothing", async () => {
    const unit = new FakeAmbitBootloader(AMBYTE_TABLE);
    const finished: BenchFlashResult[] = [];
    const credentials: BenchFlashRecord = {
      start: () => Promise.resolve(),
      finish: (result) => {
        finished.push(result);
        return Promise.resolve();
      },
    };
    const flash: BenchFlashRecord = {
      start: () => Promise.reject(new Error("The flash could not be recorded")),
      finish: () => Promise.reject(new Error("The flash was never started")),
    };

    const run = new BenchFlash({
      spec: FLASH_FAMILY_SPECS.ambyte,
      deviceSerial: DEVICE_SERIAL,
      release: ambyteRelease(),
      settings: SETTINGS,
      bootloader: unit,
      records: [credentials, flash],
      restart: { awaitReport: () => Promise.resolve({ version: "2.3.0", printed: "" }) },
      onStage: () => undefined,
      onProgress: () => undefined,
      now: () => 1_000,
    }).run();

    await expect(run).rejects.toThrow("The flash could not be recorded");
    expect(finished).toEqual([
      { outcome: "failed", failure: { step: "record", code: "RECORD_REFUSED", values: {} } },
    ]);
    expect(unit.calls).toEqual([]);
  });

  it("fails every row with the unit check's failure, and succeeds them with what it reported", async () => {
    const failed = await flashAmbyte({ check: failingCheck });
    const passed = await flashAmbyte({ check: passingCheck });

    expect(failed.result).toEqual({ outcome: "failed", failure: OTHER_THING });
    expect(failed.rows).toEqual([
      "credentials start",
      "flash start",
      "credentials failed",
      "flash failed",
    ]);
    expect(passed.result).toEqual({ outcome: "succeeded", unit: UNIT_REPORT });
  });

  it("asks about the network once every row succeeded, and a network not joined fails nothing", async () => {
    const wifi: AmbyteWifiOutcome = { outcome: "notJoined", networks: ["JII-Field"], seconds: 60 };

    const { result, rows, stages } = await flashAmbyte({ check: passingCheck, wifi });

    expect(rows).toEqual([
      "credentials start",
      "flash start",
      "credentials succeeded",
      "flash succeeded",
      "network asked",
    ]);
    expect(stages.slice(-2)).toEqual(["restarting", "joining"]);
    expect(result).toEqual({ outcome: "succeeded", unit: { ...UNIT_REPORT, wifi } });
  });

  it("asks nothing about the network of a unit whose check failed", async () => {
    const { result, rows, stages } = await flashAmbyte({
      check: failingCheck,
      wifi: { outcome: "joined", networks: ["JII-Field"] },
    });

    expect(result).toEqual({ outcome: "failed", failure: OTHER_THING });
    expect(rows).not.toContain("network asked");
    expect(stages).not.toContain("joining");
  });
});
