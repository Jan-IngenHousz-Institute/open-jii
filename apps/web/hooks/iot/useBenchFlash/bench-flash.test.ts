import {
  PARTITION_TABLE,
  ambyteImages,
  checkedRelease,
  manifestImages,
} from "@/test/bench-release";
import { createFlashAction } from "@/test/factories";
import { FakeAmbitBootloader } from "@/test/fake-ambit-bootloader";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  MAX_DEVICE_MESSAGE_LENGTH,
  zReportedDeviceActionFailure,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type * as IotModule from "@repo/iot";
import type { FlashImage } from "@repo/iot";
import { FLASH_FAMILY_SPECS } from "@repo/iot";
import { AppImageSigner, buildAppImage } from "@repo/iot/flash/testing/signed-app-image";
import type { SerialPort } from "@repo/iot/transport/web";

import type { AmbyteUnitReport } from "./ambyte-unit-check";
import type { AmbyteWifiOutcome } from "./ambyte-wifi-check";
import {
  BENCH_FLASH_STEPS,
  BenchFlash,
  RESTART_WAIT_SECONDS,
  isStepAfterVerify,
  unfinishedWriteOf,
} from "./bench-flash";
import type {
  BenchFlashFailure,
  BenchFlashParts,
  BenchFlashRecord,
  BenchFlashResult,
  BenchFlashStage,
  BenchFlashStep,
  KeptRelease,
  RestartReport,
  UnitCheck,
  UnitNetworkCheck,
  UnitRestart,
} from "./bench-flash";
import type { CheckedRelease } from "./checked-release";
import { SerialUnitRestart } from "./serial-unit-restart";
import type { UnitStorage } from "./web-serial-access";

const trusted = vi.hoisted((): string[] => []);

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<typeof IotModule>()),
  AMBYTE_RELEASE_KEY_DIGESTS: trusted,
}));

const DEVICE_SERIAL = "94A9901C2B3D";
const UNIT_MAC = "94:a9:90:1c:2b:3d";

/** A unit that gave no address before the flash, with a chip nobody registered. */
const UNKNOWN_UNIT = { unitSerial: undefined, otherDeviceOf: () => Promise.resolve(null) };

const image = (...values: number[]) => new Uint8Array(values);

const AMBIT_RELEASE = {
  family: "ambit",
  images: manifestImages("ambit-fw-v1.4.0.bin"),
  version: "1.4.0",
} as const;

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

interface Session {
  bootloader?: FakeAmbitBootloader;
  deviceSerial?: string;
  unitSerial?: string;
  otherDeviceOf?: BenchFlashParts["otherDeviceOf"];
  report?: RestartReport;
  restart?: UnitRestart;
}

async function flashOnce({
  bootloader,
  deviceSerial = DEVICE_SERIAL,
  unitSerial,
  otherDeviceOf = UNKNOWN_UNIT.otherDeviceOf,
  report,
  restart,
}: Session = {}) {
  const unit = bootloader ?? new FakeAmbitBootloader(PARTITION_TABLE);
  const release = await checkedRelease(AMBIT_RELEASE);
  const record: string[] = [];
  const finished: BenchFlashResult[] = [];
  const stages: BenchFlashStage[] = [];
  const deadlines: number[] = [];

  const result = await new BenchFlash({
    spec: FLASH_FAMILY_SPECS.ambit,
    deviceSerial,
    unitSerial,
    otherDeviceOf,
    release,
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

// A refused row and settings that were not issued stop a flash before anything is written.
it("counts only the restart and the identity check as steps after the images verified", () => {
  expect(BENCH_FLASH_STEPS.filter(isStepAfterVerify)).toEqual(["restart", "check_identity"]);
});

describe("BenchFlash", () => {
  it("writes the four regions, checks them back and succeeds once the unit reports the manifest's version", async () => {
    const { result, record, finished, stages, unit } = await flashOnce();

    expect(result).toEqual({ outcome: "succeeded" });
    expect(record).toEqual(["start", "finish"]);
    expect(finished).toEqual([{ outcome: "succeeded" }]);
    expect(stages).toEqual(["connecting", "writing", "verifying", "restarting"]);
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

  it("writes a MiniPAR's four images, never its settings, and wants the release's version back", async () => {
    const release = await checkedRelease({
      family: "minipar",
      images: manifestImages("minipar-fw-v1.7.1.bin"),
      version: "1.7.1",
    });
    const flashMinipar = async (version: string, table = PARTITION_TABLE) => {
      const unit = new FakeAmbitBootloader(table);
      unit.memory.set(0x9000, image(0x4e, 0x56, 0x53));

      const result = await new BenchFlash({
        spec: FLASH_FAMILY_SPECS.minipar,
        deviceSerial: DEVICE_SERIAL,
        ...UNKNOWN_UNIT,
        release,
        bootloader: unit,
        records: [],
        restart: { awaitReport: () => Promise.resolve({ version, printed: "" }) },
        onStage: () => undefined,
        onProgress: () => undefined,
      }).run();
      return { result, unit };
    };

    const flashed = await flashMinipar("1.7.1");
    const otherTable = await flashMinipar("1.7.1", image(0xaa, 0x50, 0x01, 0x03));
    const developerBuild = await flashMinipar("1.7.1-2-gabc123-dirty");

    expect(flashed.result).toEqual({ outcome: "succeeded" });
    expect(flashed.unit.calls).toContain("write 0,8000,e000,10000");
    expect(flashed.unit.memory.get(0x9000)).toEqual(image(0x4e, 0x56, 0x53));
    expect(failureOf(otherTable.result)?.code).toBe("PARTITION_TABLE_MISMATCH");
    expect(otherTable.unit.hasWritten).toBe(false);
    expect(failureOf(developerBuild.result)).toMatchObject({
      code: "RESTART_VERSION_MISMATCH",
      values: { expected: "1.7.1", reported: "1.7.1-2-gabc123-dirty" },
    });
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

  it("flashes a device registered under a typed serial, and holds the restarted unit to its chip", async () => {
    const chips: string[] = [];
    const restart: UnitRestart = {
      awaitReport: (_deadline, chipMac) => {
        chips.push(chipMac);
        return Promise.resolve({ version: "1.4.0", printed: "" });
      },
    };

    const { result, unit } = await flashOnce({ deviceSerial: "AMB-07", restart });

    expect(result).toEqual({ outcome: "succeeded" });
    expect(unit.hasWritten).toBe(true);
    expect(chips).toEqual([UNIT_MAC]);
  });

  it("refuses a chip with another address than the unit gave before, on a device whose own cannot tell", async () => {
    const swapped = await flashOnce({
      deviceSerial: "AMB-07",
      unitSerial: "94:a9:90:1c:2b:3e",
    });
    const sameUnit = await flashOnce({ deviceSerial: "AMB-07", unitSerial: "94A9901C2B3D" });

    expect(failureOf(swapped.result)).toEqual({
      step: "check_unit",
      code: "UNIT_SWAPPED",
      values: { expectedSerial: "94:a9:90:1c:2b:3e", reportedSerial: UNIT_MAC },
    });
    expect(swapped.unit.hasWritten).toBe(false);
    expect(sameUnit.result).toEqual({ outcome: "succeeded" });
  });

  it("judges a unit that named no address before as it did without one", async () => {
    const { result } = await flashOnce({ deviceSerial: "AMB-07", unitSerial: "" });

    expect(result).toEqual({ outcome: "succeeded" });
  });

  it("refuses a chip registered as another device, naming that device by its name or its serial", async () => {
    const asked: string[] = [];
    const registeredAs = (name: string | null) => (chipMac: string) => {
      asked.push(chipMac);
      return Promise.resolve({ name, serialNumber: DEVICE_SERIAL });
    };

    const named = await flashOnce({
      deviceSerial: "AMB-07",
      otherDeviceOf: registeredAs("Ambit 12"),
    });
    const nameless = await flashOnce({ deviceSerial: "AMB-07", otherDeviceOf: registeredAs(null) });

    expect(failureOf(named.result)).toEqual({
      step: "check_unit",
      code: "UNIT_IS_OTHER_DEVICE",
      values: { deviceName: "Ambit 12", reportedSerial: UNIT_MAC },
    });
    expect(failureOf(nameless.result)?.values).toEqual({
      deviceName: DEVICE_SERIAL,
      reportedSerial: UNIT_MAC,
    });
    expect(asked).toEqual([UNIT_MAC, UNIT_MAC]);
    expect(named.unit.hasWritten).toBe(false);
    expect(named.unit.calls.slice(-2)).toEqual(["leave", "close"]);
  });

  it("writes nothing when the platform does not say whose the chip is", async () => {
    const { result, unit } = await flashOnce({
      deviceSerial: "AMB-07",
      otherDeviceOf: () => Promise.reject(new Error("Offline")),
    });

    expect(failureOf(result)).toEqual({
      step: "check_unit",
      code: "UNIT_LOOKUP_FAILED",
      values: { deviceSerial: "AMB-07", reportedSerial: UNIT_MAC },
    });
    expect(unit.hasWritten).toBe(false);
  });

  it("asks nobody whose the chip is when the device's own serial is its address", async () => {
    const otherDeviceOf = vi.fn(() => Promise.reject(new Error("Offline")));

    const { result } = await flashOnce({ otherDeviceOf });

    expect(result).toEqual({ outcome: "succeeded" });
    expect(otherDeviceOf).not.toHaveBeenCalled();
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

  it("refuses another unit that answers in the flashed one's place, whatever release it runs", async () => {
    const { result } = await flashOnce({
      report: { printed: "", otherSerial: "94:a9:90:1c:2b:ff" },
    });

    expect(failureOf(result)).toEqual({
      step: "restart",
      code: "UNIT_MISMATCH",
      values: { deviceSerial: DEVICE_SERIAL, reportedSerial: "94:a9:90:1c:2b:ff" },
    });
  });

  it("names the written chip and the unit that answered when the device's serial is no address", async () => {
    const { result } = await flashOnce({
      deviceSerial: "AMB-07",
      report: { printed: "", otherSerial: "94:a9:90:1c:2b:ff" },
    });

    expect(failureOf(result)).toEqual({
      step: "restart",
      code: "UNIT_SWAPPED",
      values: { expectedSerial: UNIT_MAC, reportedSerial: "94:a9:90:1c:2b:ff" },
    });
  });

  it("keeps what the unit printed before its port went as the message of a restart that timed out", async () => {
    const flashed = serialPort();
    let clock = 0;
    const restart = new SerialUnitRestart(flashed, [flashed], () => undefined, {
      read: (_port, onLost) => {
        onLost?.("Guru Meditation Error: Core 0 panic'ed");
        return Promise.resolve(undefined);
      },
      grantedPorts: () => Promise.resolve([]),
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
      values: { seconds: RESTART_WAIT_SECONDS },
      deviceMessage: "Guru Meditation Error: Core 0 panic'ed",
    });
  });

  it("records no device message when the unit printed nothing", async () => {
    const { result } = await flashOnce({ report: { printed: "  " } });

    expect(failureOf(result)).not.toHaveProperty("deviceMessage");
  });
});

const AMBYTE_MAC = "94:a9:90:1c:2b:3d";

const SETTINGS: FlashImage = { name: "settings", offset: 0x9000, data: image(0x4e, 0x56, 0x53) };

const ERASED_TABLE = image(0xff, 0xff, 0xff, 0xff);

let ambyteApp: Uint8Array<ArrayBuffer>;
let ambyteRelease: CheckedRelease;

const ambyteReleaseFor = (unit?: UnitStorage) =>
  checkedRelease({ family: "ambyte", images: ambyteImages(ambyteApp), version: "2.3.0", unit });

beforeAll(async () => {
  const signer = await AppImageSigner.create();
  trusted.push(signer.keyDigest);

  ambyteApp = await signer.sign(await buildAppImage({ version: "2.3.0" }));
  ambyteRelease = await ambyteReleaseFor();
});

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
  release?: CheckedRelease | KeptRelease;
  report?: RestartReport;
  check?: UnitCheck;
  /** What the unit's network check ends with; asked of no unit when absent. */
  wifi?: AmbyteWifiOutcome;
  /** The partition table on the unit. */
  table?: Uint8Array;
  networkName?: string;
  deviceSerial?: string;
}

async function flashAmbyte({
  release = ambyteRelease,
  report = { version: "2.3.0", printed: "" },
  check,
  wifi,
  table = PARTITION_TABLE,
  networkName,
  deviceSerial = DEVICE_SERIAL,
}: AmbyteSession = {}) {
  const unit = new FakeAmbitBootloader(table);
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
    deviceSerial,
    ...UNKNOWN_UNIT,
    release,
    settings: SETTINGS,
    networkName,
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

  it("writes a release checked for a blank unit only where the partition table is erased", async () => {
    const release = await ambyteReleaseFor({ kind: "blank" });

    const erased = await flashAmbyte({ release, table: ERASED_TABLE });
    const flashedBefore = await flashAmbyte({ release });

    expect(erased.result).toEqual({ outcome: "succeeded" });
    expect(failureOf(flashedBefore.result)).toEqual({
      step: "check_storage",
      code: "UNIT_STORAGE_UNKNOWN",
      values: { version: "2.3.0" },
    });
    expect(flashedBefore.unit.calls).toEqual(["connect", "md5 8000", "leave", "close"]);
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

  it("writes no credentials to a device registered under a typed serial, with a reason of its own", async () => {
    const { result, unit } = await flashAmbyte({ deviceSerial: "AMB-07" });

    expect(failureOf(result)).toEqual({
      step: "check_unit",
      code: "UNIT_NOT_COMPARABLE",
      values: { deviceSerial: "AMB-07" },
    });
    expect(unit.hasWritten).toBe(false);
  });

  it("keeps what the unit printed without the name of the network it was given", async () => {
    const networkName = "Lab (2.4) $& 1";
    const printed = (name: string) =>
      `wifi:connected with ${name}, aid = 1\nE (912) wifi: ${name} rejected, not Lab`;

    const silent = await flashAmbyte({ networkName, report: { printed: printed(networkName) } });
    const older = await flashAmbyte({
      networkName,
      report: { version: "2.2.0", printed: printed(networkName) },
    });

    expect(failureOf(silent.result)).toMatchObject({
      code: "RESTART_TIMEOUT",
      deviceMessage: printed("[SSID]"),
    });
    expect(failureOf(older.result)).toMatchObject({
      code: "RESTART_VERSION_MISMATCH",
      deviceMessage: printed("[SSID]"),
    });
  });

  it("leaves out the network an Ambyte flashed without settings says it joins", async () => {
    const printed = [
      'I (812) wifi_manager: wifi_creds: applying seeded credentials for SSID "Field, "North""',
      "I (912) wifi:connected with Field, aid station, aid = 1, channel 6, BW20",
      'I (915) wifi_manager: Associated with AP "Field-North"',
      "I (931) wifi_manager: Got IP from AP",
      'I (990) wifi_manager: Associated with AP "Fie',
    ].join("\r\n");

    const { result } = await flashAmbyte({ report: { printed } });

    const { deviceMessage } = failureOf(result) ?? {};
    expect(deviceMessage).not.toMatch(/Field|North|Fie|station/);
    expect(deviceMessage?.split("\r\n")).toEqual([
      "I (812) wifi_manager: wifi_creds: applying seeded credentials for SSID [SSID]",
      "I (912) wifi:connected with [SSID], aid = 1, channel 6, BW20",
      "I (915) wifi_manager: Associated with AP [SSID]",
      "I (931) wifi_manager: Got IP from AP",
      "I (990) wifi_manager: Associated with AP [SSID]",
    ]);
  });

  it("leaves out the address of the access point an Ambyte says it joined", async () => {
    const printed = [
      "I (912) wifi:connected with Field, aid = 1, channel 6, BW20, bssid = 3c:84:6a:0f:12:9e",
      "I (915) wifi:<ba-add>idx:0 (ifx:0, 3c:84:6a:0f:12:9e), tid:0, ssn:0, winSize:64",
      "I (918) wifi:mode : sta (94:a9:90:1c:2b:3d)",
      "I (990) wifi:connected with Field, aid = 1, channel 6, BW20, bssid = 3C:84:6",
    ].join("\r\n");

    const { result } = await flashAmbyte({ report: { printed } });

    expect(failureOf(result)?.deviceMessage?.split("\r\n")).toEqual([
      "I (912) wifi:connected with [SSID], aid = 1, channel 6, BW20, bssid = [BSSID]",
      "I (915) wifi:<ba-add>idx:0 (ifx:0, [BSSID]), tid:0, ssn:0, winSize:64",
      "I (918) wifi:mode : sta (94:a9:90:1c:2b:3d)",
      "I (990) wifi:connected with [SSID], aid = 1, channel 6, BW20, bssid = [BSSID]",
    ]);
  });

  it("finds a network's name whose last space was trimmed off with the message", async () => {
    const { result } = await flashAmbyte({
      networkName: "JII Field ",
      report: { printed: "wifi: joining JII Field" },
    });

    expect(failureOf(result)?.deviceMessage).toBe("wifi: joining [SSID]");
  });

  it("leaves no part of the network's name where a long message is cut", async () => {
    const networkName = "JII-Field";
    const padding = "x".repeat(MAX_DEVICE_MESSAGE_LENGTH - 4);

    const { result } = await flashAmbyte({
      networkName,
      report: { printed: `${padding}${networkName}` },
    });

    expect(failureOf(result)?.deviceMessage).toBe(`${padding}[SSI`);
  });

  it("fails the rows already started when a later start is refused, and writes nothing", async () => {
    const unit = new FakeAmbitBootloader(PARTITION_TABLE);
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
      ...UNKNOWN_UNIT,
      release: ambyteRelease,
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

  it("gives every other row its result when one of them does not take it", async () => {
    const finished: BenchFlashResult[] = [];
    const refusing: BenchFlashRecord = {
      start: () => Promise.resolve(),
      finish: () => Promise.reject(new Error("The credentials row was finished before")),
    };
    const flash: BenchFlashRecord = {
      start: () => Promise.resolve(),
      finish: (result) => {
        finished.push(result);
        return Promise.resolve();
      },
    };

    const run = new BenchFlash({
      spec: FLASH_FAMILY_SPECS.ambyte,
      deviceSerial: AMBYTE_MAC,
      ...UNKNOWN_UNIT,
      release: ambyteRelease,
      settings: SETTINGS,
      bootloader: new FakeAmbitBootloader(PARTITION_TABLE),
      records: [refusing, flash],
      restart: { awaitReport: () => Promise.resolve({ version: "2.3.0", printed: "" }) },
      onStage: () => undefined,
      onProgress: () => undefined,
      now: () => 1_000,
    }).run();

    await expect(run).rejects.toBeInstanceOf(Error);
    expect(finished).toHaveLength(1);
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
    const wifi: AmbyteWifiOutcome = { outcome: "notJoined", network: "JII-Field", seconds: 60 };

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
      wifi: { outcome: "joined", network: "JII-Field" },
    });

    expect(result).toEqual({ outcome: "failed", failure: OTHER_THING });
    expect(rows).not.toContain("network asked");
    expect(stages).not.toContain("joining");
  });
});

describe("unfinishedWriteOf", () => {
  const V140 = { tag: "v1.4.0", version: "1.4.0" };
  const V130 = { tag: "v1.3.0", version: "1.3.0" };

  const failedAt = (step: BenchFlashStep | "from_a_later_page", written = V140) =>
    createFlashAction({
      written,
      outcome: "failed",
      failure: { step, code: "FLASH_WRITE_FAILED", values: {} },
    });

  it.each(["write", "verify", "restart", "check_identity"] as const)(
    "names the release of a flash that failed at %s",
    (step) => {
      expect(unfinishedWriteOf([failedAt(step), createFlashAction({ written: V130 })])).toEqual(
        V140,
      );
    },
  );

  it.each([
    "download",
    "check_release",
    "check_storage",
    "connect",
    "check_unit",
    "check_partition_table",
    "record",
  ] as const)("looks past a flash that stopped at %s, which wrote nothing", (step) => {
    const refused = failedAt(step, V130);

    expect(unfinishedWriteOf([refused, failedAt("write")])).toEqual(V140);
    expect(unfinishedWriteOf([refused, createFlashAction()])).toBeNull();
    expect(unfinishedWriteOf([refused])).toBeNull();
  });

  it.each([
    { name: "succeeded", since: createFlashAction({ written: V130 }) },
    { name: "has no result", since: createFlashAction({ outcome: "started" }) },
    { name: "stopped at a step this page does not know", since: failedAt("from_a_later_page") },
    { name: "went over the air", since: { ...failedAt("write"), channel: "air" as const } },
  ])("names none once a later flash $name", ({ since }) => {
    expect(unfinishedWriteOf([since, failedAt("write")])).toBeNull();
  });
});
