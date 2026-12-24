import type { AmbyteWifi } from "@/hooks/iot/useBenchFlash/ambyte-wifi-check";
import type { SettingsWrite } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import type { CheckedRelease } from "@/hooks/iot/useBenchFlash/checked-release";
import { FirmwareFiles } from "@/hooks/iot/useBenchFlash/firmware-files";
import { SERIAL_ACCESS } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { SerialAccess, UnitReply } from "@/hooks/iot/useBenchFlash/web-serial-access";
import {
  PARTITION_TABLE,
  ambyteBundle,
  ambyteImages,
  checkedRelease,
  manifestImages,
  manifestJson,
} from "@/test/bench-release";
import { stubBlobReading } from "@/test/blob-reading";
import { createFirmwareRelease, createFlashAction } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type * as IotModule from "@repo/iot";
import type { AmbyteIdentity, BootloaderUnit, FlashPlan } from "@repo/iot";
import { Md5 } from "@repo/iot";
import { AppImageSigner, buildAppImage } from "@repo/iot/flash/testing/signed-app-image";
import type { SerialPort } from "@repo/iot/transport/web";

import { BenchMemberFlasher } from "./bench-member-flasher";
import type {
  GroupFlashMember,
  MemberFlashReport,
  MemberFlashed,
  MemberWrite,
  PersonNeed,
} from "./group-bench-flash-run";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const FLASH_ID = "22222222-2222-4222-8222-222222222222";
const SERIAL = "94A9901C2B3D";

const unit = vi.hoisted(() => {
  const state: {
    chip: string;
    mac: string;
    version?: string;
    /** The thing name an Ambyte's `identity` names, absent for an Ambit. */
    thingName?: string;
    memory: Map<number, Uint8Array>;
    unplugsAtWrite: boolean;
    /** Resets that leave the unit in its downloader before one starts it. */
    parkedResets: number;
    writes: number;
    /** The offsets of each write, in hex. */
    plans: string[];
  } = {
    chip: "ESP32-C3",
    mac: "94:a9:90:1c:2b:3d",
    version: "1.3.0",
    memory: new Map(),
    unplugsAtWrite: false,
    parkedResets: 0,
    writes: 0,
    plans: [],
  };
  return state;
});

const trusted = vi.hoisted((): string[] => []);

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<typeof IotModule>()),
  AMBYTE_RELEASE_KEY_DIGESTS: trusted,
}));

/** The ROM bootloader of the unit on the port, keeping the flash it was written. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", () => ({
  EsptoolBootloader: class {
    identify(): Promise<BootloaderUnit> {
      return Promise.resolve({ chip: unit.chip, mac: unit.mac });
    }
    connect(): Promise<BootloaderUnit> {
      return this.identify();
    }
    regionMd5(offset: number, size: number) {
      const region = new Uint8Array(size).fill(0xff);
      region.set((unit.memory.get(offset) ?? new Uint8Array()).subarray(0, size));
      return Promise.resolve(Md5.hex(region));
    }
    write(plan: FlashPlan) {
      unit.writes += 1;
      if (unit.unplugsAtWrite) {
        return Promise.reject(new Error("The device has been lost."));
      }
      for (const image of plan.images) {
        unit.memory.set(image.offset, image.data);
      }
      unit.plans.push(plan.images.map((image) => image.offset.toString(16)).join(","));
      const isRelease = plan.images.some((image) => image.offset === 0);
      unit.version = isRelease ? "1.4.0" : unit.version;
      return Promise.resolve();
    }
    leave() {
      unit.parkedResets -= 1;
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
  },
}));

const IMAGES = manifestImages("ambit-fw-v1.4.0.bin");

function octetStream(data: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
}

async function serveRelease(served = IMAGES) {
  const manifestBytes = new TextEncoder().encode(
    JSON.stringify(await manifestJson(IMAGES, "1.4.0")),
  );

  return server.mount(contract.iot.downloadIotFirmwareAsset, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="asset"',
    },
    body: (call: SpyCall) => {
      const name = String(call.params.asset);
      const image = new Map(Object.entries(served)).get(name)?.data ?? new Uint8Array();
      return octetStream(name === "manifest.json" ? manifestBytes : image);
    },
  });
}

function serveRecord(startStatus?: number) {
  const row = createFlashAction({ id: FLASH_ID, deviceId: DEVICE_ID, outcome: "started" });
  return {
    start: server.mount(contract.iot.startDeviceFlash, { body: row, status: startStatus }),
    finish: server.mount(contract.iot.finishDeviceFlash, { body: row }),
  };
}

function fakePort(): SerialPort {
  return {
    readable: null,
    writable: null,
    open: () => Promise.resolve(),
    close: () => Promise.resolve(),
    getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
    setSignals: () => Promise.resolve(),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
}

/** What a restarted Ambyte names in its `identity`, when it names a thing. */
function identity(): AmbyteIdentity | undefined {
  if (unit.thingName === undefined) {
    return undefined;
  }

  return {
    mac: unit.mac,
    thingName: unit.thingName,
    firmware: unit.version ?? null,
    contract: 1,
    schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
    capabilities: ["identity", "rtc"],
    storage: null,
  };
}

/**
 * The bench's serial ports: which ones answer, on a clock that moves only when the flasher waits.
 * Each wait also waits for `held`, when given.
 */
function fakeAccess(answers: (port: SerialPort) => boolean, held?: Promise<void>): SerialAccess {
  let clock = 0;

  return {
    read: (port) => {
      const isParked = unit.parkedResets >= 0;
      const reply: UnitReply = isParked
        ? { printed: "", isSilent: true }
        : { version: unit.version, printed: "", identity: identity() };
      return Promise.resolve(answers(port) ? reply : undefined);
    },
    grantedPorts: () => Promise.resolve([]),
    pause: (ms) => {
      clock += ms;
      return held ?? Promise.resolve();
    },
    now: () => clock,
  };
}

function target(port: SerialPort): GroupFlashMember {
  return {
    deviceId: DEVICE_ID,
    serialNumber: SERIAL,
    family: "ambit",
    unitId: "unit-1",
    unitSerial: SERIAL,
    source: { kind: "serial", port },
    release: { kind: "picked", release: V140, isDefault: true },
    reported: "1.3.0",
    storage: { kind: "declared", formats: null },
  };
}

/** The flash's end, with where the unit went once the search for it ended. */
async function settled(flashing: Promise<MemberFlashed>) {
  const { end, unitReturn } = await flashing;
  return { end, unitReturn: await unitReturn };
}

function reporter() {
  const stages: string[] = [];
  const needsPerson: (PersonNeed | null)[] = [];
  const report: MemberFlashReport = {
    onStage: (stage) => stages.push(stage),
    onNeedsPerson: (needs) => needsPerson.push(needs),
  };
  return { report, stages, needsPerson };
}

const V140 = createFirmwareRelease({ version: "v1.4.0" });

const requestPort = vi.fn();
let restoreBlobReading: () => void;
let ambit: CheckedRelease;
let ambyte: CheckedRelease;
let signer: AppImageSigner;

beforeAll(async () => {
  restoreBlobReading = stubBlobReading();
  signer = await AppImageSigner.create();
  trusted.push(signer.keyDigest);

  const app = await signer.sign(await buildAppImage({ version: "1.4.0" }));
  ambit = await checkedRelease({ family: "ambit", images: IMAGES, version: "1.4.0" });
  ambyte = await checkedRelease({ family: "ambyte", images: ambyteImages(app), version: "1.4.0" });
});

afterAll(() => {
  restoreBlobReading();
});

beforeEach(() => {
  unit.chip = "ESP32-C3";
  unit.thingName = undefined;
  unit.plans = [];
  unit.mac = "94:a9:90:1c:2b:3d";
  unit.version = "1.3.0";
  unit.unplugsAtWrite = false;
  unit.parkedResets = 0;
  unit.writes = 0;
  unit.memory.clear();
  unit.memory.set(0x8000, PARTITION_TABLE);
  requestPort.mockReset();
  vi.stubGlobal("navigator", { ...navigator, serial: { requestPort, getPorts: vi.fn() } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("BenchMemberFlasher", () => {
  it("writes the release, records the flash row and hands back the port the unit answered on", async () => {
    const record = serveRecord();
    const port = fakePort();
    const { report, stages } = reporter();

    const flashed = await settled(
      new BenchMemberFlasher(fakeAccess(() => true)).flash(
        target(port),
        { release: ambit },
        report,
      ),
    );

    expect(flashed).toEqual({
      end: { kind: "succeeded", version: "1.4.0" },
      unitReturn: { kind: "port", port },
    });
    expect(record.start.params).toMatchObject({ deviceId: DEVICE_ID });
    expect(record.start.body).toEqual({ tag: "v1.4.0", version: "1.4.0" });
    expect(record.finish.body).toEqual({ outcome: "succeeded" });
    expect(stages).toEqual(["connecting", "writing", "verifying", "restarting"]);
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("refuses a unit swapped since the match, records it failed and finds the unit again", async () => {
    unit.mac = "94:a9:90:1c:2b:ff";
    const record = serveRecord();
    const port = fakePort();

    const flashed = await settled(
      new BenchMemberFlasher(fakeAccess(() => true)).flash(
        target(port),
        { release: ambit },
        reporter().report,
      ),
    );

    expect(flashed.end).toMatchObject({
      kind: "failed",
      step: "check_unit",
      reason: { code: "UNIT_MISMATCH" },
    });
    expect(record.finish.body).toMatchObject({
      outcome: "failed",
      failure: { step: "check_unit", code: "UNIT_MISMATCH" },
    });
    expect(flashed.unitReturn).toEqual({ kind: "port", port });
    expect(unit.writes).toBe(0);
  });

  it("holds a member whose serial is no address to the one its unit named, and writes to no other", async () => {
    const record = serveRecord();
    const labelled: GroupFlashMember = {
      ...target(fakePort()),
      serialNumber: "AMB-07",
      unitSerial: "94:a9:90:1c:2b:ff",
    };

    await settled(
      new BenchMemberFlasher(fakeAccess(() => true)).flash(
        labelled,
        { release: ambit },
        reporter().report,
      ),
    );

    expect(record.finish.body).toEqual({
      outcome: "failed",
      failure: {
        step: "check_unit",
        code: "UNIT_SWAPPED",
        values: { expectedSerial: "94:a9:90:1c:2b:ff", reportedSerial: unit.mac },
      },
    });
    expect(unit.writes).toBe(0);
  });

  it("ends a refused flash before it has searched for the unit's port", async () => {
    unit.mac = "94:a9:90:1c:2b:ff";
    serveRecord();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    const flashed = await new BenchMemberFlasher(fakeAccess(() => false, held)).flash(
      target(fakePort()),
      { release: ambit },
      reporter().report,
    );
    let isSearched = false;
    void flashed.unitReturn.then(() => {
      isSearched = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(flashed.end).toMatchObject({ kind: "failed", reason: { code: "UNIT_MISMATCH" } });
    expect(isSearched).toBe(false);

    release();

    expect(await flashed.unitReturn).toEqual({ kind: "lost" });
  });

  it("records a unit unplugged mid-write as failed at the write, and hands back no port", async () => {
    unit.unplugsAtWrite = true;
    const record = serveRecord();

    const flashed = await settled(
      new BenchMemberFlasher(fakeAccess(() => false)).flash(
        target(fakePort()),
        { release: ambit },
        reporter().report,
      ),
    );

    expect(flashed).toEqual({
      end: {
        kind: "failed",
        reason: { code: "FLASH_WRITE_FAILED", values: {} },
        step: "write",
        deviceMessage: undefined,
        isUnrecorded: false,
      },
      unitReturn: { kind: "lost" },
    });
    expect(record.finish.body).toMatchObject({ outcome: "failed", failure: { step: "write" } });
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("needs a person when the port does not come back, and finishes on the port they choose", async () => {
    const record = serveRecord();
    const chosen = fakePort();
    const { report, needsPerson } = reporter();
    const flasher = new BenchMemberFlasher(fakeAccess((port) => port === chosen));
    report.onNeedsPerson = (needs) => {
      needsPerson.push(needs);
      if (needs === "choosePort") {
        flasher.offer(chosen);
      }
    };

    const flashed = await settled(flasher.flash(target(fakePort()), { release: ambit }, report));

    expect(needsPerson).toContain("choosePort");
    expect(flashed).toEqual({
      end: { kind: "succeeded", version: "1.4.0" },
      unitReturn: { kind: "port", port: chosen },
    });
    expect(record.finish.body).toEqual({ outcome: "succeeded" });
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("does not take another unit on the release for the one it flashed", async () => {
    const record = serveRecord();
    const { report, needsPerson } = reporter();
    const access: SerialAccess = {
      ...fakeAccess(() => true),
      read: () =>
        Promise.resolve({ version: "1.4.0", serial: "94:a9:90:1c:2b:ff", printed: "Ready" }),
    };

    const { end } = await settled(
      new BenchMemberFlasher(access).flash(target(fakePort()), { release: ambit }, report),
    );

    const mismatch = { deviceSerial: SERIAL, reportedSerial: "94:a9:90:1c:2b:ff" };
    expect(end).toMatchObject({
      kind: "failed",
      reason: { code: "UNIT_MISMATCH", values: mismatch },
      step: "restart",
    });
    expect(needsPerson).toContain("choosePort");
    expect(record.finish.body).toEqual({
      outcome: "failed",
      failure: { step: "restart", code: "UNIT_MISMATCH", values: mismatch },
    });
  });

  it("writes nothing when the record refuses the start", async () => {
    serveRecord(403);
    const port = fakePort();

    const flashed = await settled(
      new BenchMemberFlasher(fakeAccess(() => true)).flash(
        target(port),
        { release: ambit },
        reporter().report,
      ),
    );

    expect(flashed).toEqual({
      end: { kind: "failed", reason: { code: "FLASH_NOT_RECORDED", values: {} } },
      unitReturn: { kind: "port", port },
    });
    expect(unit.writes).toBe(0);
  });

  it("says why a flash stopped, though the record did not take it", async () => {
    unit.mac = "94:a9:90:1c:2b:3e";
    serveRecord();
    server.mount(contract.iot.finishDeviceFlash, { status: 500 });

    const { end } = await settled(
      new BenchMemberFlasher(fakeAccess(() => true)).flash(
        target(fakePort()),
        { release: ambit },
        reporter().report,
      ),
    );

    expect(end).toMatchObject({
      kind: "failed",
      reason: { code: "UNIT_MISMATCH" },
      step: "check_unit",
      isUnrecorded: true,
    });
    expect(unit.writes).toBe(0);
  });

  it("says only that the result was not recorded when the write went through", async () => {
    serveRecord();
    server.mount(contract.iot.finishDeviceFlash, { status: 500 });

    const { end } = await settled(
      new BenchMemberFlasher(fakeAccess(() => true)).flash(
        target(fakePort()),
        { release: ambit },
        reporter().report,
      ),
    );

    expect(end).toEqual({
      kind: "failed",
      reason: { code: "FLASH_RESULT_NOT_RECORDED", values: {} },
    });
    expect(unit.writes).toBe(1);
  });

  it("walks a mock unit through the stages without recording anything", async () => {
    const record = serveRecord();
    const { report, stages } = reporter();

    const flashed = await settled(
      new BenchMemberFlasher(fakeAccess(() => true)).flash(
        { ...target(fakePort()), source: { kind: "mock", index: 1, family: "ambit" } },
        { release: ambit },
        report,
      ),
    );

    expect(flashed).toEqual({
      end: { kind: "succeeded", version: "1.4.0" },
      unitReturn: { kind: "source" },
    });
    expect(stages).toEqual(["connecting", "writing", "verifying", "restarting"]);
    expect(record.start.called).toBe(false);
  });
});

const AMBYTE_V140 = createFirmwareRelease({
  version: "v1.4.0",
  assets: [
    {
      name: "ambyte-iot-v1.4.0.zip",
      sizeBytes: 1024,
      downloadUrl: "https://example.org/ambyte-iot-v1.4.0.zip",
    },
  ],
});

function serveAmbyteRelease(app: Uint8Array<ArrayBuffer>) {
  const bundle = ambyteBundle(ambyteImages(app));

  return server.mount(contract.iot.downloadIotFirmwareAsset, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="asset"',
    },
    body: () => octetStream(bundle),
  });
}

const SETTINGS_IMAGE = new Uint8Array([0x4e, 0x56, 0x53]);

/** An issued settings image for the bench Ambyte, with its credentials row as call records. */
function issuedSettings(): SettingsWrite & { calls: string[] } {
  const calls: string[] = [];
  return {
    held: {
      thingName: "ambyte_bench_1",
      issuedWriteId: "55555555-5555-4555-8555-555555555555",
      networkName: "JII-Field",
      image: { name: "settings", offset: 0x9000, data: SETTINGS_IMAGE },
    },
    record: {
      start: () => {
        calls.push("start");
        return Promise.resolve();
      },
      finish: (result) => {
        calls.push(result.outcome === "succeeded" ? "succeeded" : `failed ${result.failure.code}`);
        return Promise.resolve();
      },
    },
    calls,
  };
}

const setClock = () => ({
  set: (epochSeconds: number) => Promise.resolve({ epochSeconds, utc: "2026-12-22 20:00:00" }),
});

/** The unit's Wi-Fi, which it joins by the given question, or never. */
function wifiJoining(atQuestion?: number) {
  const asked: number[] = [];
  const wifi: AmbyteWifi = {
    during: (work) =>
      work(() => {
        asked.push(asked.length + 1);
        const hasJoined = atQuestion !== undefined && asked.length >= atQuestion;
        return Promise.resolve({ connected: hasJoined, provisioned: true });
      }),
  };
  return { asked, wifiOn: () => wifi };
}

function ambyteTarget(port: SerialPort): GroupFlashMember {
  return {
    ...target(port),
    family: "ambyte",
    release: { kind: "picked", release: AMBYTE_V140, isDefault: true },
  };
}

function flashAmbyte(
  port: SerialPort,
  write: MemberWrite,
  access?: SerialAccess,
  { wifiOn } = wifiJoining(1),
  { report } = reporter(),
) {
  return settled(
    new BenchMemberFlasher(access, setClock, wifiOn).flash(ambyteTarget(port), write, report),
  );
}

describe("BenchMemberFlasher for an Ambyte", () => {
  beforeEach(() => {
    unit.chip = "ESP32-S3";
  });

  it("writes the release alone on Flash, and reads the restarted version as the Ambyte panel does", async () => {
    const record = serveRecord();
    const port = fakePort();
    const ambyteRead = vi
      .spyOn(SERIAL_ACCESS.ambyte, "read")
      .mockImplementation(() =>
        Promise.resolve({ version: unit.version, printed: "", identity: identity() }),
      );
    const ambitRead = vi.spyOn(SERIAL_ACCESS.ambit, "read");

    const flashed = await flashAmbyte(port, { release: ambyte });

    expect(flashed).toEqual({
      end: { kind: "succeeded", version: "1.4.0" },
      unitReturn: { kind: "port", port },
    });
    expect(unit.plans).toEqual(["0,8000,f000,20000"]);
    expect(unit.memory.has(0x9000)).toBe(false);
    expect(ambyteRead.mock.calls.map(([asked]) => asked)).toEqual([port]);
    expect(ambitRead).not.toHaveBeenCalled();
    expect(record.start.body).toEqual({ tag: "v1.4.0", version: "1.4.0" });
    expect(record.finish.body).toEqual({ outcome: "succeeded" });
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("resets an Ambyte that stayed in its downloader once more, and says to replug it meanwhile", async () => {
    unit.parkedResets = 1;
    const record = serveRecord();
    const bench = reporter();

    const flashed = await flashAmbyte(
      fakePort(),
      { release: ambyte },
      fakeAccess(() => true),
      wifiJoining(1),
      bench,
    );

    expect(flashed.end).toEqual({ kind: "succeeded", version: "1.4.0" });
    expect(record.finish.body).toEqual({ outcome: "succeeded" });
    expect(bench.needsPerson).toEqual(["replug", null]);
  });

  it("writes the release with the issued image, finishes both rows and sets the clock", async () => {
    unit.thingName = "ambyte_bench_1";
    const record = serveRecord();
    const settings = issuedSettings();

    const flashed = await flashAmbyte(
      fakePort(),
      { release: ambyte, settings },
      fakeAccess(() => true),
    );

    expect(flashed.end).toEqual({
      kind: "succeeded",
      version: "1.4.0",
      unit: {
        firmware: "1.4.0",
        schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
        clock: { outcome: "set", utc: "2026-12-22 20:00:00" },
        wifi: { outcome: "joined", network: "JII-Field" },
      },
    });
    expect(unit.plans).toEqual(["0,8000,9000,f000,20000"]);
    expect(Array.from(unit.memory.get(0x9000) ?? [])).toEqual(Array.from(SETTINGS_IMAGE));
    expect(settings.calls).toEqual(["start", "succeeded"]);
    expect(record.finish.body).toEqual({ outcome: "succeeded" });
  });

  it("writes the image alone over the release the unit runs, starting no flash row", async () => {
    unit.thingName = "ambyte_bench_1";
    const record = serveRecord();
    const settings = issuedSettings();

    const flashed = await flashAmbyte(
      fakePort(),
      { release: { keeps: "1.3.0" }, settings },
      fakeAccess(() => true),
    );

    expect(flashed.end).toMatchObject({ kind: "succeeded", version: "1.3.0" });
    expect(unit.plans).toEqual(["9000"]);
    expect(settings.calls).toEqual(["start", "succeeded"]);
    expect(record.start.called).toBe(false);
  });

  it("records both rows before it waits for the Wi-Fi, and warns of a network not joined", async () => {
    unit.thingName = "ambyte_bench_1";
    const record = serveRecord();
    const settings = issuedSettings();
    const bench = reporter();
    const recordedAtJoining: unknown[] = [];
    const onStage = bench.report.onStage;
    bench.report.onStage = (stage) => {
      onStage(stage);
      if (stage === "joining") {
        recordedAtJoining.push(record.finish.body, ...settings.calls);
      }
    };
    const wifi = wifiJoining();

    const flashed = await flashAmbyte(
      fakePort(),
      { release: ambyte, settings },
      fakeAccess(() => true),
      wifi,
      bench,
    );

    expect(recordedAtJoining).toEqual([{ outcome: "succeeded" }, "start", "succeeded"]);
    expect(bench.stages.at(-1)).toBe("joining");
    expect(wifi.asked.length).toBeGreaterThan(1);
    expect(flashed.end).toMatchObject({
      kind: "succeeded",
      unit: { wifi: { outcome: "notJoined", network: "JII-Field", seconds: 60 } },
    });
  });

  it("records what a silent unit printed without the network's name", async () => {
    const record = serveRecord();
    const access: SerialAccess = {
      ...fakeAccess(() => true),
      read: () => Promise.resolve({ printed: "wifi: joining JII-Field" }),
    };

    await flashAmbyte(fakePort(), { release: ambyte, settings: issuedSettings() }, access);

    expect(record.finish.body).toMatchObject({
      outcome: "failed",
      failure: { code: "RESTART_TIMEOUT", deviceMessage: "wifi: joining [SSID]" },
    });
  });

  it("fails the credentials row when the restarted unit names another thing", async () => {
    unit.thingName = "ambyte_other";
    serveRecord();
    const settings = issuedSettings();

    const flashed = await flashAmbyte(
      fakePort(),
      { release: ambyte, settings },
      fakeAccess(() => true),
    );

    expect(flashed.end).toMatchObject({
      kind: "failed",
      step: "check_identity",
      reason: {
        code: "THING_NAME_MISMATCH",
        values: { expected: "ambyte_bench_1", reported: "ambyte_other" },
      },
    });
    expect(settings.calls).toEqual(["start", "failed THING_NAME_MISMATCH"]);
  });
});

describe("BenchMemberFlasher.check", () => {
  const checkAmbyte = () =>
    new BenchMemberFlasher().check(ambyteTarget(fakePort()), AMBYTE_V140, new FirmwareFiles());

  it("passes an Ambit's release without recording a row", async () => {
    await serveRelease();
    const record = serveRecord();

    const checked = await new BenchMemberFlasher().check(
      target(fakePort()),
      V140,
      new FirmwareFiles(),
    );

    expect(checked).toMatchObject({
      outcome: "passed",
      release: { tag: "v1.4.0", version: "1.4.0" },
    });
    expect(record.start.called).toBe(false);
  });

  // The platform allows one person sixty files a minute, and a group can hold 300 units.
  it("reads each file of a release once, however many units take it from the same run", async () => {
    const served = await serveRelease();
    const files = new FirmwareFiles();
    const flasher = new BenchMemberFlasher();

    const checks = [];
    for (let member = 0; member < 3; member++) {
      checks.push(await flasher.check(target(fakePort()), V140, files));
    }

    expect(checks.map((check) => check.outcome)).toEqual(["passed", "passed", "passed"]);
    expect(served.callCount).toBe(Object.keys(IMAGES).length + 1);
  });

  it("asks again for a file that did not arrive", async () => {
    const files = new FirmwareFiles();
    const flasher = new BenchMemberFlasher();
    server.mount(contract.iot.downloadIotFirmwareAsset, { status: 429 });
    serveRecord();

    const missed = await flasher.check(target(fakePort()), V140, files);
    await serveRelease();
    const next = await flasher.check(target(fakePort()), V140, files);

    expect(missed).toMatchObject({ failure: { code: "RELEASE_UNREADABLE" } });
    expect(next.outcome).toBe("passed");
  });

  it("refuses an Ambyte release nobody signed, and records it for a unit on a port", async () => {
    serveAmbyteRelease(await buildAppImage({ version: "1.4.0" }));
    const record = serveRecord();
    const failure = {
      step: "check_release",
      code: "RELEASE_NOT_SIGNED",
      values: { version: "1.4.0" },
    };

    expect(await checkAmbyte()).toEqual({ outcome: "refused", failure });
    expect(record.finish.body).toEqual({ outcome: "failed", failure });
  });

  it("checks a mock unit's release too, and records no refusal of it", async () => {
    const app = { offset: "0x10000", data: new Uint8Array([0xe9]) };
    await serveRelease({ ...IMAGES, "ambit-fw-v1.4.0.bin": app });
    const record = serveRecord();
    const mock: GroupFlashMember = {
      ...target(fakePort()),
      source: { kind: "mock", index: 1, family: "ambit" },
    };

    const checked = await new BenchMemberFlasher().check(mock, V140, new FirmwareFiles());

    expect(checked).toMatchObject({ failure: { code: "IMAGE_DIGEST_MISMATCH" } });
    expect(record.start.called).toBe(false);
  });

  it("holds the release's storage against what the member's unit declares", async () => {
    const storage = { readable: [1, 2], written: 2, fallback: 1 };
    serveAmbyteRelease(await signer.sign(await buildAppImage({ version: "1.4.0", storage })));
    serveRecord();

    expect(await checkAmbyte()).toMatchObject({
      failure: { step: "check_storage", code: "RELEASE_STORAGE_MISMATCH" },
    });
  });

  it("records no row when the release cannot be read", async () => {
    server.mount(contract.iot.downloadIotFirmwareAsset, { status: 404 });
    const record = serveRecord();

    expect(await checkAmbyte()).toEqual({
      outcome: "refused",
      failure: { step: "download", code: "RELEASE_UNREADABLE", values: {} },
    });
    expect(record.start.called).toBe(false);
  });
});
