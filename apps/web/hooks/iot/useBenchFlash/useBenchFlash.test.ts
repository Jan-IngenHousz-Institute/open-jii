import { orpc } from "@/lib/orpc";
import {
  PARTITION_TABLE,
  ambyteBundle,
  ambyteImages,
  manifestImages,
  manifestJson,
} from "@/test/bench-release";
import type { ReleaseImages } from "@/test/bench-release";
import { stubBlobReading } from "@/test/blob-reading";
import { createFirmwareRelease, createFlashAction, createIotDevice } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { AmbyteWifiReading, BootloaderUnit, FlashPlan } from "@repo/iot";
import { Md5 } from "@repo/iot";
import { buildAppImage } from "@repo/iot/flash/testing/signed-app-image";
import type { SerialPort } from "@repo/iot/transport/web";

import type { FlashTarget, SettingsWrite } from "./bench-flash-session";
import { useBenchFlash } from "./useBenchFlash";
import type { ReadyUnit } from "./useBenchFlash";
import type { NamedFamily, PortFailure, ReadOptions, UnitStorage } from "./web-serial-access";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const FLASH_ID = "22222222-2222-4222-8222-222222222222";
const SERIAL = "94A9901C2B3D";
const MAC = "94:a9:90:1c:2b:3d";
const OTHER_MAC = "94:a9:90:1c:2b:3e";
const HELD = {
  thingName: "ambyte_bench_1",
  issuedWriteId: "55555555-5555-4555-8555-555555555555",
  networkName: "JII-Field",
  image: { name: "settings", offset: 0x9000, data: new Uint8Array([0x4e, 0x56, 0x53]) },
};

const unit = vi.hoisted(() => {
  const state: {
    chip: string;
    mac: string;
    version?: string;
    /** The MAC the unit's app names, absent when it names none. */
    serial?: string;
    /** The thing name an Ambyte's `identity` names, absent for an Ambit. */
    thingName?: string;
    /** What an Ambyte said of its storage, absent when it did not answer. */
    storage?: UnitStorage;
    memory: Map<number, Uint8Array>;
    /** Holds the unit's answer about its Wi-Fi back until it resolves. */
    joining: Promise<void>;
    /** Holds a write back until it resolves. */
    writing: Promise<void>;
    /** The other family the unit named, absent when it is the one it was asked as. */
    otherFamily?: NamedFamily;
    /** Why the unit's port gives no answer: it does not open, or goes while the unit is asked. */
    gone?: PortFailure | "lost";
    /** Holds the unit's answer back until it resolves. */
    answering: Promise<void>;
    /** What each question was told to stop on. */
    signals: (AbortSignal | undefined)[];
    bootloaderSilent: boolean;
    /** The ports the browser hands back, which a reset unit can change. */
    granted: SerialPort[];
    /** Runs once the bootloader has reset the unit, which can change the port. */
    afterReset: () => void;
    /** How often the unit's app and its bootloader were asked. */
    reads: number;
    connects: number;
  } = {
    chip: "ESP32-C3",
    mac: "94:a9:90:1c:2b:3d",
    version: "1.3.0",
    memory: new Map(),
    joining: Promise.resolve(),
    writing: Promise.resolve(),
    answering: Promise.resolve(),
    signals: [],
    bootloaderSilent: false,
    granted: [],
    afterReset: () => undefined,
    reads: 0,
    connects: 0,
  };
  return state;
});

/** The ROM bootloader of the unit on the port, keeping the flash it was written. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", () => ({
  EsptoolBootloader: class {
    connect(): Promise<BootloaderUnit> {
      unit.connects += 1;
      return Promise.resolve({ chip: unit.chip, mac: unit.mac });
    }
    identify(): Promise<BootloaderUnit> {
      return unit.bootloaderSilent ? Promise.reject(new Error("No answer")) : this.connect();
    }
    regionMd5(offset: number, size: number) {
      const region = new Uint8Array(size).fill(0xff);
      region.set((unit.memory.get(offset) ?? new Uint8Array()).subarray(0, size));
      return Promise.resolve(Md5.hex(region));
    }
    async write(plan: FlashPlan) {
      await unit.writing;
      for (const image of plan.images) {
        unit.memory.set(image.offset, image.data);
      }
      const isRelease = plan.images.some((image) => image.offset === 0);
      unit.version = isRelease ? "1.4.0" : unit.version;
    }
    leave() {
      unit.afterReset();
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
  },
}));

/** The unit's app, which names the version it runs in its hello. */
vi.mock("./web-serial-access", () => ({
  WebSerialAccess: class {
    async read(_port: SerialPort, { onNotOpened, onLost, signal }: ReadOptions = {}) {
      unit.reads += 1;
      unit.signals.push(signal);
      await unit.answering;
      if (unit.gone === "lost") {
        onLost?.("");
        return undefined;
      }
      if (unit.gone !== undefined) {
        onNotOpened?.(unit.gone);
        return undefined;
      }

      const identity = unit.thingName && {
        mac: unit.mac,
        thingName: unit.thingName,
        firmware: unit.version ?? null,
        contract: 1,
        schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
        capabilities: ["identity", "rtc"],
        storage: null,
      };
      const { version, serial, storage, otherFamily } = unit;
      return { version, serial, printed: "", identity, storage, otherFamily };
    }
    grantedPorts() {
      return Promise.resolve([...unit.granted]);
    }
    pause() {
      return Promise.resolve();
    }
    now() {
      return Date.now();
    }
  },
}));

/** The restarted Ambyte's console, which takes the clock. */
vi.mock("./serial-ambyte-clock", () => ({
  SerialAmbyteClock: class {
    set(epochSeconds: number) {
      return Promise.resolve({ epochSeconds, utc: "2026-12-22 20:00:00" });
    }
  },
}));

/** The same console, asked whether the unit joined its Wi-Fi. */
vi.mock("./serial-ambyte-wifi", () => ({
  SerialAmbyteWifi: class {
    during<T>(work: (ask: () => Promise<AmbyteWifiReading>) => Promise<T>) {
      return work(async () => {
        await unit.joining;
        return { connected: true, provisioned: true };
      });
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

async function serveRelease(images: ReleaseImages = IMAGES, version = "1.4.0") {
  const manifestBytes = new TextEncoder().encode(
    JSON.stringify(await manifestJson(images, version)),
  );

  return server.mount(contract.iot.downloadIotFirmwareAsset, {
    // The client reads a body as a File only when it sees a length or a file name.
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="asset"',
    },
    body: (call: SpyCall) => {
      const name = String(call.params.asset);
      const image = new Map(Object.entries(images)).get(name)?.data ?? new Uint8Array();
      return octetStream(name === "manifest.json" ? manifestBytes : image);
    },
  });
}

function serveRecord() {
  const row = createFlashAction({ id: FLASH_ID, deviceId: DEVICE_ID, outcome: "started" });
  return {
    start: server.mount(contract.iot.startDeviceFlash, { body: row }),
    finish: server.mount(contract.iot.finishDeviceFlash, { body: row }),
  };
}

function stubSerial(requestPort: () => Promise<unknown>) {
  vi.stubGlobal("navigator", { ...navigator, serial: { requestPort, getPorts: vi.fn() } });
}

const port: SerialPort = {
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

const readyUnit = (
  reported: string | null = "1.3.0",
  storage: UnitStorage = { kind: "unknown" },
): ReadyUnit => ({
  kind: "ready",
  port,
  serial: undefined,
  reported,
  storage,
});

const DECLARES_NONE: UnitStorage = { kind: "declared", formats: null };

const AMBIT: FlashTarget = { deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" };
const AMBYTE: FlashTarget = { ...AMBIT, family: "ambyte" };
const LABEL = "AMB-07";
const LABELLED_AMBIT: FlashTarget = { ...AMBIT, serialNumber: LABEL };

/** Checks a release for the ready unit and, only when it passes, writes it, as the panel does. */
function useCheckedFlash(target: FlashTarget, handed?: Parameters<typeof useBenchFlash>[1]) {
  const bench = useBenchFlash(target, handed);

  async function checkAndFlash(release: FirmwareRelease, settings?: SettingsWrite) {
    const read = bench.state.kind === "ready" ? bench.state : readyUnit("1.3.0", DECLARES_NONE);
    const checked = await bench.check(read, release, null);
    if (checked !== undefined) {
      await bench.flash(read, checked, settings);
    }
  }

  return { ...bench, checkAndFlash };
}

let restoreBlobReading: () => void;

beforeAll(() => {
  restoreBlobReading = stubBlobReading();
});

afterAll(() => {
  restoreBlobReading();
});

beforeEach(() => {
  unit.chip = "ESP32-C3";
  unit.serial = undefined;
  unit.thingName = undefined;
  unit.storage = undefined;
  unit.mac = "94:a9:90:1c:2b:3d";
  unit.version = "1.3.0";
  unit.memory.clear();
  unit.memory.set(0x8000, PARTITION_TABLE);
  unit.joining = Promise.resolve();
  unit.writing = Promise.resolve();
  unit.otherFamily = undefined;
  unit.gone = undefined;
  unit.answering = Promise.resolve();
  unit.signals = [];
  unit.bootloaderSilent = false;
  unit.granted = [];
  unit.afterReset = () => undefined;
  unit.reads = 0;
  unit.connects = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useBenchFlash", () => {
  it("asks the chosen unit which firmware it runs before any release is downloaded", async () => {
    const assets = await serveRelease();
    const record = serveRecord();
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() => useCheckedFlash(AMBIT));

    await act(() => result.current.connect());

    expect(result.current.state).toEqual(readyUnit());
    expect(assets.called).toBe(false);
    expect(record.start.called).toBe(false);
  });

  it("holds a unit that names no firmware as having reported none", async () => {
    unit.version = undefined;
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() => useCheckedFlash(AMBIT));

    await act(() => result.current.connect());

    expect(result.current.state).toEqual(readyUnit(null));
  });

  it("records nothing when the person closes the port chooser", async () => {
    const assets = await serveRelease();
    const record = serveRecord();
    stubSerial(() => Promise.reject(new Error("No port selected by the user.")));
    const { result } = renderHook(() => useCheckedFlash(AMBIT));

    await act(() => result.current.connect());

    expect(result.current.state).toEqual({ kind: "idle" });
    expect(assets.called).toBe(false);
    expect(record.start.called).toBe(false);
  });

  it("flashes on the port already chosen, records the tag and manifest version, and the success", async () => {
    const assets = await serveRelease();
    const record = serveRecord();
    const requestPort = vi.fn(() => Promise.resolve(port));
    stubSerial(requestPort);
    const { result } = renderHook(() => useCheckedFlash(AMBIT));

    await act(() => result.current.connect());
    await act(() =>
      result.current.checkAndFlash(createFirmwareRelease({ version: "v1.4.0-rc.3" })),
    );

    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(result.current.state).toEqual({ kind: "done", version: "1.4.0", written: "release" });
    expect(record.start.body).toEqual({ tag: "v1.4.0-rc.3", version: "1.4.0" });
    expect(record.finish.params).toMatchObject({ deviceId: DEVICE_ID, flashId: FLASH_ID });
    expect(record.finish.body).toEqual({ outcome: "succeeded" });
    expect(assets.calls.map((call) => call.params.asset)).toEqual([
      "manifest.json",
      "bootloader.bin",
      "partitions.bin",
      "boot_app0.bin",
      "ambit-fw-v1.4.0.bin",
    ]);
  });

  it("asks the unit on a port it was handed, and flashes there without opening the chooser", async () => {
    await serveRelease();
    const record = serveRecord();
    const requestPort = vi.fn(() => Promise.resolve(port));
    stubSerial(requestPort);
    const handed = { port, mac: MAC, grantedBefore: [port] };
    const { result } = renderHook(() => useCheckedFlash(AMBIT, handed));

    expect(result.current.state).toEqual({ kind: "readingUnit" });
    await waitFor(() => expect(result.current.state).toEqual({ ...readyUnit(), serial: MAC }));

    await act(() => result.current.checkAndFlash(createFirmwareRelease({ version: "v1.4.0" })));

    expect(result.current.state).toEqual({ kind: "done", version: "1.4.0", written: "release" });
    expect(record.finish.params).toMatchObject({ deviceId: DEVICE_ID });
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("takes the unit that names the device's MAC, however it writes it", async () => {
    unit.serial = "94:A9:90:1C:2B:3D";
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() => useCheckedFlash(AMBIT));

    await act(() => result.current.connect());

    expect(result.current.state).toEqual({ ...readyUnit(), serial: unit.serial });
  });

  it("names a unit with another MAC on a chosen port, and on one it was handed", async () => {
    unit.serial = "94:A9:90:1C:2B:3E";
    const otherUnit = {
      kind: "otherUnit",
      values: { deviceSerial: SERIAL, reportedSerial: "94:A9:90:1C:2B:3E" },
    };
    stubSerial(() => Promise.resolve(port));
    const chosen = renderHook(() => useCheckedFlash(AMBIT));
    const handed = { port, mac: MAC, grantedBefore: [port] };

    await act(() => chosen.result.current.connect());
    expect(chosen.result.current.state).toEqual(otherUnit);

    const { result } = renderHook(() => useCheckedFlash(AMBIT, handed));
    await waitFor(() => expect(result.current.state).toEqual(otherUnit));
  });

  it("names the family of a unit of another one, on a chosen port and on one it was handed", async () => {
    unit.version = undefined;
    unit.otherFamily = "minipar";
    const otherFamily = { kind: "otherFamily", named: "minipar", registered: "ambit" };
    stubSerial(() => Promise.resolve(port));
    const chosen = renderHook(() => useCheckedFlash(AMBIT));
    const handed = { port, mac: MAC, grantedBefore: [port] };

    await act(() => chosen.result.current.connect());
    expect(chosen.result.current.state).toEqual(otherFamily);

    const { result } = renderHook(() => useCheckedFlash(AMBIT, handed));
    await waitFor(() => expect(result.current.state).toEqual(otherFamily));
  });

  it.each([
    ["does not open because another program holds it", "portInUse", "portInUse"],
    ["does not open", "openFailed", "openFailed"],
    ["goes while the unit is asked", "lost", "portLost"],
  ] as const)("offers no release on a port that %s", async (_case, gone, reason) => {
    unit.gone = gone;
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() => useCheckedFlash(AMBIT));

    await act(() => result.current.connect());

    expect(result.current.state).toEqual({ kind: "portUnread", reason });
  });

  describe("when the page is gone while its unit is asked", () => {
    /** The unit's answer, held back for as long as the test likes. */
    function holdAnswer() {
      let answer: () => void = () => undefined;
      unit.answering = new Promise((resolve) => {
        answer = resolve;
      });
      return () => answer();
    }

    it("lets go of a chosen port", async () => {
      const answer = holdAnswer();
      stubSerial(() => Promise.resolve(port));
      const { result, unmount } = renderHook(() => useCheckedFlash(AMBIT));
      const connecting = result.current.connect();
      await waitFor(() => expect(unit.reads).toBe(1));

      unmount();

      expect(unit.signals[0]?.aborted).toBe(true);
      answer();
      await connecting;
    });

    it("lets go of a handed port, and asks it no more", async () => {
      unit.version = undefined;
      const answer = holdAnswer();
      const handed = { port, mac: MAC, grantedBefore: [port] };
      const { unmount } = renderHook(() => useCheckedFlash(AMBIT, handed));
      await waitFor(() => expect(unit.reads).toBe(1));

      unmount();

      expect(unit.signals[0]?.aborted).toBe(true);
      answer();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unit.reads).toBe(1);
    });

    it("still reads a handed port after a development remount, and only once", async () => {
      const handed = { port, mac: MAC, grantedBefore: [port] };
      const { result } = renderHook(() => useCheckedFlash(AMBIT, handed), {
        reactStrictMode: true,
      });

      await waitFor(() => expect(result.current.state).toEqual({ ...readyUnit(), serial: MAC }));

      expect(unit.signals.filter((signal) => signal?.aborted === false)).toHaveLength(1);
    });

    it("leaves a flash under way alone", async () => {
      await serveRelease();
      const record = serveRecord();
      const write = Promise.withResolvers<undefined>();
      unit.writing = write.promise.then(() => undefined);
      const { result, unmount } = renderHook(() => useCheckedFlash(AMBIT));
      const flashing = result.current.checkAndFlash(createFirmwareRelease());
      await waitFor(() => expect(unit.connects).toBe(1));

      unmount();
      write.resolve(undefined);
      await flashing;

      expect(record.finish.body).toEqual({ outcome: "succeeded" });
    });
  });

  it("reads the unit again on another port handed in for the same device", async () => {
    const first = { port, mac: MAC, grantedBefore: [port] };
    const second = { port: { ...port }, mac: MAC, grantedBefore: [] };
    const { result, rerender } = renderHook(({ handed }) => useCheckedFlash(AMBIT, handed), {
      initialProps: { handed: first },
    });
    await waitFor(() => expect(result.current.state).toEqual({ ...readyUnit(), serial: MAC }));

    unit.version = "1.4.0";
    rerender({ handed: second });

    expect(result.current.state).toEqual({ kind: "readingUnit" });
    await waitFor(() =>
      expect(result.current.state).toEqual({
        ...readyUnit("1.4.0"),
        serial: MAC,
        port: second.port,
      }),
    );
  });

  it("finishes the row as failed when the unit on the port is another one", async () => {
    await serveRelease();
    const record = serveRecord();
    unit.mac = "94:a9:90:1c:2b:3e";
    const { result } = renderHook(() => useCheckedFlash(AMBIT));

    await act(() => result.current.checkAndFlash(createFirmwareRelease()));

    expect(result.current.state).toMatchObject({
      kind: "failed",
      failure: { step: "check_unit", code: "UNIT_MISMATCH" },
    });
    expect(record.finish.body).toEqual({
      outcome: "failed",
      failure: {
        step: "check_unit",
        code: "UNIT_MISMATCH",
        values: { deviceSerial: SERIAL, reportedSerial: "94:a9:90:1c:2b:3e" },
      },
    });
  });

  it("holds the chip to the address its unit named on the port, for a device registered under a typed serial", async () => {
    await serveRelease();
    const record = serveRecord();
    const lookup = server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    stubSerial(() => Promise.resolve(port));
    unit.serial = OTHER_MAC;
    const { result } = renderHook(() => useCheckedFlash(LABELLED_AMBIT));

    await act(() => result.current.connect());
    // The unit in its place names none.
    unit.serial = undefined;
    await act(() => result.current.checkAndFlash(createFirmwareRelease()));

    expect(record.finish.body).toEqual({
      outcome: "failed",
      failure: {
        step: "check_unit",
        code: "UNIT_SWAPPED",
        values: { expectedSerial: OTHER_MAC, reportedSerial: MAC },
      },
    });
    expect(unit.memory.has(0)).toBe(false);
    expect(lookup.called).toBe(false);
  });

  it("holds the chip to the address read in its bootloader, for a port it was handed", async () => {
    await serveRelease();
    const record = serveRecord();
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    const handed = { port, mac: OTHER_MAC, grantedBefore: [port] };
    const { result } = renderHook(() => useCheckedFlash(LABELLED_AMBIT, handed));
    await waitFor(() => expect(result.current.state.kind).toBe("ready"));

    await act(() => result.current.checkAndFlash(createFirmwareRelease()));

    expect(record.finish.body).toMatchObject({
      failure: {
        code: "UNIT_SWAPPED",
        values: { expectedSerial: OTHER_MAC, reportedSerial: MAC },
      },
    });
    expect(unit.memory.has(0)).toBe(false);
  });

  it("writes nothing to a chip registered as another device, and keeps that device's name out of the record", async () => {
    await serveRelease();
    const record = serveRecord();
    const lookup = server.mount(contract.iot.lookupIotDevice, {
      body: { device: createIotDevice({ serialNumber: MAC, name: "Ambit 12" }) },
    });
    const { result } = renderHook(() => useCheckedFlash(LABELLED_AMBIT));

    await act(() => result.current.checkAndFlash(createFirmwareRelease()));

    expect(lookup.calls[0]?.query).toEqual({ deviceType: "ambit", serialNumber: MAC });
    expect(record.finish.body).toEqual({
      outcome: "failed",
      failure: {
        step: "check_unit",
        code: "UNIT_IS_OTHER_DEVICE",
        values: { reportedSerial: MAC },
      },
    });
    expect(unit.memory.has(0)).toBe(false);
  });

  it("flashes a chip nobody registered, and one the platform answers as the device itself", async () => {
    await serveRelease();
    serveRecord();
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    const { result } = renderHook(() => useCheckedFlash(LABELLED_AMBIT));

    await act(() => result.current.checkAndFlash(createFirmwareRelease()));
    expect(result.current.state).toMatchObject({ kind: "done", version: "1.4.0" });

    server.mount(contract.iot.lookupIotDevice, {
      body: { device: createIotDevice({ id: DEVICE_ID, serialNumber: MAC }) },
    });
    await act(() => result.current.checkAndFlash(createFirmwareRelease()));
    expect(result.current.state).toMatchObject({ kind: "done", version: "1.4.0" });
  });

  it("writes nothing when the platform does not answer whose the chip is in time", async () => {
    await serveRelease();
    const record = serveRecord();
    server.mount(contract.iot.lookupIotDevice, { body: { device: null }, delay: "infinite" });
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort());
    const { result } = renderHook(() => useCheckedFlash(LABELLED_AMBIT));

    await act(() => result.current.checkAndFlash(createFirmwareRelease()));

    expect(record.finish.body).toMatchObject({
      failure: {
        step: "check_unit",
        code: "UNIT_LOOKUP_FAILED",
        values: { deviceSerial: LABEL, reportedSerial: MAC },
      },
    });
    expect(unit.memory.has(0)).toBe(false);
  });

  it("refuses a release whose manifest cannot be read, recording nothing, and keeps the unit ready", async () => {
    server.mount(contract.iot.downloadIotFirmwareAsset, { status: 404 });
    const record = serveRecord();
    const { result } = renderHook(() => useCheckedFlash(AMBIT));

    await act(() => result.current.checkAndFlash(createFirmwareRelease()));

    expect(result.current.state).toEqual({
      ...readyUnit("1.3.0", DECLARES_NONE),
      check: {
        kind: "refused",
        failure: { step: "download", code: "RELEASE_UNREADABLE", values: {} },
      },
    });
    expect(record.start.called).toBe(false);
  });

  it("records a refused Ambyte release as a failed flash, and writes nothing", async () => {
    unit.chip = "ESP32-S3";
    const app = await buildAppImage({ version: "1.4.0" });
    server.mount(contract.iot.downloadIotFirmwareAsset, {
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": 'attachment; filename="asset"',
      },
      body: () => octetStream(ambyteBundle(ambyteImages(app))),
    });
    const record = serveRecord();
    const failure = {
      step: "check_release",
      code: "RELEASE_NOT_SIGNED",
      values: { version: "1.4.0" },
    };
    const { result } = renderHook(() => useCheckedFlash(AMBYTE));

    await act(() =>
      result.current.checkAndFlash(
        createFirmwareRelease({
          version: "v1.4.0",
          assets: [
            {
              name: "ambyte-iot-v1.4.0.zip",
              sizeBytes: 1024,
              downloadUrl: "https://example.org/ambyte-iot-v1.4.0.zip",
            },
          ],
        }),
      ),
    );

    expect(result.current.state).toEqual({
      ...readyUnit("1.3.0", DECLARES_NONE),
      check: { kind: "refused", failure },
    });
    expect(record.start.body).toEqual({ tag: "v1.4.0", version: "1.4.0" });
    expect(record.finish.body).toEqual({ outcome: "failed", failure });
    expect(unit.memory.has(0x0)).toBe(false);
  });

  it("reads a MiniPAR's release with the Ambit's manifest reader, and writes its four images", async () => {
    const assets = await serveRelease(manifestImages("minipar-fw-v1.4.0.bin"));
    const record = serveRecord();
    const { result } = renderHook(() => useCheckedFlash({ ...AMBIT, family: "minipar" }));

    await act(() => result.current.checkAndFlash(createFirmwareRelease({ version: "v1.4.0" })));

    expect(result.current.state).toEqual({ kind: "done", version: "1.4.0", written: "release" });
    expect(assets.calls.map((call) => call.params.family)).toEqual(Array(5).fill("minipar"));
    expect([...unit.memory.keys()].sort((a, b) => a - b)).toEqual([0x0, 0x8000, 0xe000, 0x10000]);
    expect(record.finish.body).toEqual({ outcome: "succeeded" });
  });

  it("holds what an Ambyte said of its storage, and that one that did not answer said nothing", async () => {
    const declared: UnitStorage = {
      kind: "declared",
      formats: { readable: [1], written: 1, fallback: 1 },
    };
    unit.storage = declared;
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() => useCheckedFlash(AMBYTE));

    await act(() => result.current.connect());
    expect(result.current.state).toEqual(readyUnit("1.3.0", declared));

    unit.version = undefined;
    unit.storage = undefined;
    await act(() => result.current.connect());
    expect(result.current.state).toEqual(readyUnit(null, { kind: "unknown" }));
  });

  describe("asked once more before its certificate is replaced", () => {
    const READY = readyUnit("1.3.0", DECLARES_NONE);

    async function confirm(ready: ReadyUnit) {
      const { result } = renderHook(() => useCheckedFlash(AMBYTE));
      const confirmed = await act(() => result.current.confirmUnit(ready));
      return { confirmed, state: result.current.state };
    }

    beforeEach(() => {
      unit.chip = "ESP32-S3";
    });

    it("lets a unit that still names the device's MAC through, without a reset", async () => {
      unit.serial = unit.mac;

      expect(await confirm(READY)).toEqual({ confirmed: READY, state: READY });
      expect(unit.connects).toBe(0);
    });

    it("stops with the other unit's MAC when another one is on the port by now", async () => {
      unit.serial = "94:a9:90:1c:2b:3e";

      expect(await confirm(READY)).toEqual({
        confirmed: undefined,
        state: {
          kind: "otherUnit",
          values: { deviceSerial: SERIAL, reportedSerial: "94:a9:90:1c:2b:3e" },
        },
      });
    });

    it("stops at a unit of another family that is on the port by now", async () => {
      unit.otherFamily = "minipar";

      expect(await confirm(READY)).toEqual({
        confirmed: undefined,
        state: { kind: "otherFamily", named: "minipar", registered: "ambyte" },
      });
      expect(unit.connects).toBe(0);
    });

    it("stops at a unit that named its firmware and no longer answers", async () => {
      unit.version = undefined;

      expect(await confirm(READY)).toEqual({
        confirmed: undefined,
        state: {
          ...READY,
          check: {
            kind: "refused",
            failure: { step: "check_unit", code: "UNIT_SILENT", values: {} },
          },
        },
      });
    });

    describe("of a unit that names no MAC", () => {
      const BLANK = readyUnit(null, { kind: "blank" });

      beforeEach(() => {
        unit.version = undefined;
        unit.granted = [port];
      });

      it("takes the device's own chip, on the port it came back on after the reset", async () => {
        const returned = { ...port };
        unit.afterReset = () => {
          unit.granted = [returned];
        };
        const { result } = renderHook(() => useCheckedFlash(AMBYTE));

        const confirmed = await act(() => result.current.confirmUnit(BLANK));

        const back = { ...BLANK, port: returned, serial: MAC };
        expect(confirmed).toEqual(back);
        expect(confirmed?.port).toBe(returned);
        expect(result.current.state).toEqual(back);
      });

      it("stops at another chip, with its MAC", async () => {
        unit.mac = OTHER_MAC;

        expect(await confirm(BLANK)).toEqual({
          confirmed: undefined,
          state: {
            kind: "otherUnit",
            values: { deviceSerial: SERIAL, reportedSerial: OTHER_MAC },
          },
        });
      });

      it("stops at a unit that does not answer in its bootloader either", async () => {
        unit.bootloaderSilent = true;

        const failure = { step: "connect", code: "BOOTLOADER_NO_ANSWER", values: {} };
        expect(await confirm(BLANK)).toEqual({
          confirmed: undefined,
          state: { ...BLANK, check: { kind: "refused", failure } },
        });
      });
    });
  });

  it("writes nothing when the flash cannot be recorded", async () => {
    await serveRelease();
    server.mount(contract.iot.startDeviceFlash, { status: 403 });
    const { result } = renderHook(() => useCheckedFlash(AMBIT));

    await act(() => result.current.checkAndFlash(createFirmwareRelease()));

    expect(result.current.state).toEqual({
      kind: "notStarted",
      withSettings: false,
    });
    expect(unit.memory.has(0x0)).toBe(false);
  });

  it("says an Ambyte's unit lacks its credentials when a settings write cannot be recorded", async () => {
    const credentials = {
      start: vi.fn(() => Promise.reject(new Error("The write could not be recorded"))),
      finish: vi.fn(() => Promise.resolve()),
    };
    const { result } = renderHook(() => useCheckedFlash(AMBYTE));

    await act(() =>
      result.current.writeSettings(
        readyUnit(),
        { keeps: "2.2.0" },
        { held: HELD, record: credentials },
      ),
    );

    expect(result.current.state).toEqual({
      kind: "notStarted",
      withSettings: true,
    });
    expect(credentials.finish).not.toHaveBeenCalled();
    expect(unit.memory.has(0x9000)).toBe(false);
  });

  it("keeps the unit ready when the platform says the held image's certificate was replaced", async () => {
    const refusal = new ORPCError("BAD_REQUEST", {
      data: { code: "CREDENTIALS_REPLACED", details: {} },
    });
    const credentials = {
      start: vi.fn(() => Promise.reject(refusal)),
      finish: vi.fn(() => Promise.resolve()),
    };
    const ready = readyUnit("2.2.0", DECLARES_NONE);
    const { result } = renderHook(() => useCheckedFlash(AMBYTE));

    const written = await act(() =>
      result.current.writeSettings(ready, { keeps: "2.2.0" }, { held: HELD, record: credentials }),
    );

    const failure = { step: "record", code: "CREDENTIALS_REPLACED", values: {} };
    expect(written).toEqual({ outcome: "failed", failure });
    expect(result.current.state).toEqual({ ...ready, check: { kind: "refused", failure } });
    expect(unit.connects).toBe(0);
  });

  it("says why a write stopped before the unit was reached, though its row takes no result", async () => {
    const credentials = {
      start: vi.fn(() => Promise.resolve()),
      finish: vi.fn(() => Promise.reject(new Error("The result could not be recorded"))),
    };
    const misplaced = { ...HELD, image: { ...HELD.image, offset: 0x20000 } };
    const { result } = renderHook(() => useCheckedFlash(AMBYTE));

    await act(() =>
      result.current.writeSettings(
        readyUnit(),
        { keeps: "2.2.0" },
        { held: misplaced, record: credentials },
      ),
    );

    expect(credentials.finish).toHaveBeenCalledWith({
      outcome: "failed",
      failure: { step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} },
    });
    expect(result.current.state).toEqual({
      kind: "failed",
      failure: { step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} },
      isUnrecorded: true,
    });
    expect(unit.memory.size).toBe(1);
  });

  it("says the result was not recorded when a write went through and its row takes no result", async () => {
    unit.chip = "ESP32-S3";
    unit.version = "2.2.0";
    unit.thingName = "ambyte_bench_1";
    const credentials = {
      start: vi.fn(() => Promise.resolve()),
      finish: vi.fn(() => Promise.reject(new Error("The result could not be recorded"))),
    };
    const { result } = renderHook(() => useCheckedFlash(AMBYTE));

    const written = await act(() =>
      result.current.writeSettings(
        readyUnit(),
        { keeps: "2.2.0" },
        { held: HELD, record: credentials },
      ),
    );

    expect(result.current.state).toEqual({ kind: "unrecorded" });
    expect(written).toBeUndefined();
    expect(unit.memory.has(0x9000)).toBe(true);
  });

  it("writes an Ambyte's settings image alone over the release it runs, finishing only the credentials row", async () => {
    unit.chip = "ESP32-S3";
    unit.version = "2.2.0";
    unit.thingName = "ambyte_bench_1";
    const assets = await serveRelease();
    const record = serveRecord();
    const credentials = {
      start: vi.fn(() => Promise.resolve()),
      finish: vi.fn(() => Promise.resolve()),
    };
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() => useCheckedFlash(AMBYTE));

    await act(() => result.current.connect());
    await act(() =>
      result.current.writeSettings(
        readyUnit(),
        { keeps: "2.2.0" },
        { held: HELD, record: credentials },
      ),
    );

    expect(result.current.state).toEqual({
      kind: "done",
      version: "2.2.0",
      written: "settings",
      unit: {
        firmware: "2.2.0",
        schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
        clock: { outcome: "set", utc: "2026-12-22 20:00:00" },
        wifi: { outcome: "joined", network: "JII-Field" },
      },
    });
    expect(Array.from(unit.memory.get(0x9000) ?? [])).toEqual([0x4e, 0x56, 0x53]);
    expect(unit.memory.has(0x0)).toBe(false);
    expect(credentials.finish).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "succeeded" }),
    );
    expect(record.start.called).toBe(false);
    expect(assets.called).toBe(false);
  });

  it("reads the device's record again once the write is on it, while the unit is still joining", async () => {
    unit.chip = "ESP32-S3";
    unit.version = "2.2.0";
    unit.thingName = "ambyte_bench_1";
    let join: () => void = () => undefined;
    unit.joining = new Promise((resolve) => {
      join = resolve;
    });
    const actions = server.mount(contract.iot.listDeviceActions, {
      body: { items: [], page: 1, pageSize: 10, totalPages: 1, totalCount: 0 },
    });
    const credentials = {
      start: vi.fn(() => Promise.resolve()),
      finish: vi.fn(() => Promise.resolve()),
    };
    const { result } = renderHook(() => {
      useQuery(orpc.iot.listDeviceActions.queryOptions({ input: { deviceId: DEVICE_ID } }));
      return useCheckedFlash(AMBYTE);
    });
    await waitFor(() => {
      expect(actions.calls).toHaveLength(1);
    });

    let writing: Promise<unknown> = Promise.resolve();
    act(() => {
      writing = result.current.writeSettings(
        readyUnit(),
        { keeps: "2.2.0" },
        { held: HELD, record: credentials },
      );
    });

    await waitFor(() => {
      expect(actions.calls).toHaveLength(2);
    });
    expect(result.current.state).toEqual({ kind: "running", stage: "joining" });
    expect(credentials.finish).toHaveBeenCalledTimes(1);

    join();
    await act(() => writing);

    expect(result.current.state).toMatchObject({ kind: "done" });
  });

  describe("while a flash whose page was left still writes to the port", () => {
    async function leaveWhileWriting() {
      await serveRelease();
      const record = serveRecord();
      stubSerial(() => Promise.resolve(port));
      let endWrite: () => void = () => undefined;
      unit.writing = new Promise((resolve) => {
        endWrite = resolve;
      });
      const left = renderHook(() => useCheckedFlash(AMBIT));

      let flashing: Promise<unknown> = Promise.resolve();
      act(() => {
        flashing = left.result.current.checkAndFlash(createFirmwareRelease({ version: "v1.4.0" }));
      });
      await waitFor(() =>
        expect(left.result.current.state).toMatchObject({ kind: "running", stage: "writing" }),
      );
      left.unmount();

      const finishWrite = async () => {
        endWrite();
        await flashing;
      };
      return { record, finishWrite };
    }

    it("asks nothing of the unit when its port is chosen again, until the flash has ended", async () => {
      const { record, finishWrite } = await leaveWhileWriting();
      const { result } = renderHook(() => useCheckedFlash(AMBIT));

      await act(() => result.current.connect());

      expect(result.current.state).toEqual({ kind: "portFlashing" });
      expect(unit.reads).toBe(0);

      await finishWrite();
      await act(() => result.current.connect());

      expect(record.finish.body).toEqual({ outcome: "succeeded" });
      expect(result.current.state).toEqual(readyUnit("1.4.0"));
    });

    it("starts no second flash on the port", async () => {
      const { record, finishWrite } = await leaveWhileWriting();
      const { result } = renderHook(() => useCheckedFlash(AMBIT));

      await act(() => result.current.checkAndFlash(createFirmwareRelease({ version: "v1.4.0" })));

      expect(result.current.state).toEqual({ kind: "portFlashing" });
      expect(unit.connects).toBe(1);
      expect(record.start.calls).toHaveLength(1);

      await finishWrite();
    });
  });
});
