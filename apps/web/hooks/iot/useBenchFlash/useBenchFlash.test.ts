import { orpc } from "@/lib/orpc";
import { stubBlobReading } from "@/test/blob-reading";
import { createFirmwareRelease, createFlashAction } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { useQuery } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { AmbyteWifiReading, BootloaderUnit, FlashPlan } from "@repo/iot";
import { Md5 } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { useBenchFlash } from "./useBenchFlash";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const FLASH_ID = "22222222-2222-4222-8222-222222222222";
const SERIAL = "94A9901C2B3D";
const HELD = {
  thingName: "ambyte_bench_1",
  issuedWriteId: "55555555-5555-4555-8555-555555555555",
  networkCount: 1,
  networkNames: ["JII-Field"],
  image: { name: "settings", offset: 0x9000, data: new Uint8Array([0x4e, 0x56, 0x53]) },
};

const unit = vi.hoisted(() => {
  const state: {
    chip: string;
    mac: string;
    version?: string;
    /** The thing name an Ambyte's `identity` names, absent for an Ambit. */
    thingName?: string;
    memory: Map<number, Uint8Array>;
    /** Holds the unit's answer about its Wi-Fi back until it resolves. */
    joining: Promise<void>;
  } = {
    chip: "ESP32-C3",
    mac: "94:a9:90:1c:2b:3d",
    version: "1.3.0",
    memory: new Map(),
    joining: Promise.resolve(),
  };
  return state;
});

/** The ROM bootloader of the unit on the port, keeping the flash it was written. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", () => ({
  EsptoolBootloader: class {
    connect(): Promise<BootloaderUnit> {
      return Promise.resolve({ chip: unit.chip, mac: unit.mac });
    }
    regionMd5(offset: number, size: number) {
      const region = new Uint8Array(size).fill(0xff);
      region.set((unit.memory.get(offset) ?? new Uint8Array()).subarray(0, size));
      return Promise.resolve(Md5.hex(region));
    }
    write(plan: FlashPlan) {
      for (const image of plan.images) {
        unit.memory.set(image.offset, image.data);
      }
      const isRelease = plan.images.some((image) => image.offset === 0);
      unit.version = isRelease ? "1.4.0" : unit.version;
      return Promise.resolve();
    }
    leave() {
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
    read() {
      const identity = unit.thingName && {
        mac: unit.mac,
        thingName: unit.thingName,
        firmware: unit.version ?? null,
        contract: 1,
        schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
        capabilities: ["identity", "rtc"],
      };
      return Promise.resolve({ version: unit.version, printed: "", identity });
    }
    grantedPorts() {
      return Promise.resolve([]);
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

const PARTITION_TABLE = new Uint8Array([0xaa, 0x50, 0x01, 0x02]);

const IMAGES: Record<string, { offset: string; data: Uint8Array<ArrayBuffer> }> = {
  "bootloader.bin": { offset: "0x0", data: new Uint8Array([0xe9, 0x03, 0x02, 0x1f]) },
  "partitions.bin": { offset: "0x8000", data: PARTITION_TABLE },
  "boot_app0.bin": { offset: "0xe000", data: new Uint8Array([0xff, 0xff, 0xff, 0xff]) },
  "ambit-fw-v1.4.0.bin": { offset: "0x10000", data: new Uint8Array([0xe9, 0x04, 0x02, 0x20]) },
};

async function sha256(data: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function manifest() {
  const flash = await Promise.all(
    Object.entries(IMAGES).map(async ([file, { offset, data }]) => ({
      file,
      offset,
      sha256: await sha256(data),
    })),
  );
  return new TextEncoder().encode(JSON.stringify({ version: "1.4.0", flash }));
}

function octetStream(data: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
}

async function serveRelease() {
  const manifestBytes = await manifest();

  return server.mount(contract.iot.downloadIotFirmwareAsset, {
    // The client reads a body as a File only when it sees a length or a file name.
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="asset"',
    },
    body: (call: SpyCall) => {
      const name = String(call.params.asset);
      const image = new Map(Object.entries(IMAGES)).get(name)?.data ?? new Uint8Array();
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

let restoreBlobReading: () => void;

beforeAll(() => {
  restoreBlobReading = stubBlobReading();
});

afterAll(() => {
  restoreBlobReading();
});

beforeEach(() => {
  unit.chip = "ESP32-C3";
  unit.thingName = undefined;
  unit.mac = "94:a9:90:1c:2b:3d";
  unit.version = "1.3.0";
  unit.memory.clear();
  unit.memory.set(0x8000, PARTITION_TABLE);
  unit.joining = Promise.resolve();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useBenchFlash", () => {
  it("asks the chosen unit which firmware it runs before any release is downloaded", async () => {
    const assets = await serveRelease();
    const record = serveRecord();
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" }),
    );

    await act(() => result.current.connect());

    expect(result.current.state).toEqual({ kind: "ready", port, reported: "1.3.0" });
    expect(assets.called).toBe(false);
    expect(record.start.called).toBe(false);
  });

  it("holds a unit that names no firmware as having reported none", async () => {
    unit.version = undefined;
    stubSerial(() => Promise.resolve(port));
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" }),
    );

    await act(() => result.current.connect());

    expect(result.current.state).toEqual({ kind: "ready", port, reported: null });
  });

  it("records nothing when the person closes the port chooser", async () => {
    const assets = await serveRelease();
    const record = serveRecord();
    stubSerial(() => Promise.reject(new Error("No port selected by the user.")));
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" }),
    );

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
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" }),
    );

    await act(() => result.current.connect());
    await act(() => result.current.flash(port, createFirmwareRelease({ version: "v1.4.0-rc.3" })));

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
    const handed = { port, grantedBefore: [port] };
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" }, handed),
    );

    expect(result.current.state).toEqual({ kind: "readingUnit" });
    await waitFor(() =>
      expect(result.current.state).toEqual({ kind: "ready", port, reported: "1.3.0" }),
    );

    await act(() => result.current.flash(port, createFirmwareRelease({ version: "v1.4.0" })));

    expect(result.current.state).toEqual({ kind: "done", version: "1.4.0", written: "release" });
    expect(record.finish.params).toMatchObject({ deviceId: DEVICE_ID });
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("finishes the row as failed when the unit on the port is another one", async () => {
    await serveRelease();
    const record = serveRecord();
    unit.mac = "94:a9:90:1c:2b:3e";
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" }),
    );

    await act(() => result.current.flash(port, createFirmwareRelease()));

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

  it("records nothing when the release's manifest cannot be read", async () => {
    server.mount(contract.iot.downloadIotFirmwareAsset, { status: 404 });
    const record = serveRecord();
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" }),
    );

    await act(() => result.current.flash(port, createFirmwareRelease()));

    expect(result.current.state).toEqual({
      kind: "notStarted",
      reason: "releaseUnreadable",
      withSettings: false,
    });
    expect(record.start.called).toBe(false);
  });

  it("fails the issued image's row when an Ambyte's release cannot be read, and writes nothing", async () => {
    server.mount(contract.iot.downloadIotFirmwareAsset, { status: 404 });
    const record = serveRecord();
    const credentials = {
      start: vi.fn(() => Promise.resolve()),
      finish: vi.fn(() => Promise.resolve()),
    };
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambyte" }),
    );

    await act(() =>
      result.current.flash(port, createFirmwareRelease(), { held: HELD, record: credentials }),
    );

    expect(result.current.state).toEqual({
      kind: "notStarted",
      reason: "releaseUnreadable",
      withSettings: true,
    });
    expect(credentials.start).toHaveBeenCalledTimes(1);
    expect(credentials.finish).toHaveBeenCalledWith({
      outcome: "failed",
      failure: { step: "download", code: "RELEASE_UNREADABLE", values: {} },
    });
    expect(record.start.called).toBe(false);
    expect(unit.memory.has(0x9000)).toBe(false);
  });

  it("writes nothing when the flash cannot be recorded", async () => {
    await serveRelease();
    server.mount(contract.iot.startDeviceFlash, { status: 403 });
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambit" }),
    );

    await act(() => result.current.flash(port, createFirmwareRelease()));

    expect(result.current.state).toEqual({
      kind: "notStarted",
      reason: "recordRefused",
      withSettings: false,
    });
    expect(unit.memory.has(0x0)).toBe(false);
  });

  it("says an Ambyte's unit lacks its credentials when a settings write cannot be recorded", async () => {
    const credentials = {
      start: vi.fn(() => Promise.reject(new Error("The write could not be recorded"))),
      finish: vi.fn(() => Promise.resolve()),
    };
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambyte" }),
    );

    await act(() =>
      result.current.writeSettings(port, "2.2.0", { held: HELD, record: credentials }),
    );

    expect(result.current.state).toEqual({
      kind: "notStarted",
      reason: "recordRefused",
      withSettings: true,
    });
    expect(credentials.finish).not.toHaveBeenCalled();
    expect(unit.memory.has(0x9000)).toBe(false);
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
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambyte" }),
    );

    await act(() => result.current.connect());
    await act(() =>
      result.current.writeSettings(port, "2.2.0", { held: HELD, record: credentials }),
    );

    expect(result.current.state).toEqual({
      kind: "done",
      version: "2.2.0",
      written: "settings",
      unit: {
        firmware: "2.2.0",
        schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
        clock: { outcome: "set", utc: "2026-12-22 20:00:00" },
        wifi: { outcome: "joined", networks: ["JII-Field"] },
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
      return useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL, family: "ambyte" });
    });
    await waitFor(() => {
      expect(actions.calls).toHaveLength(1);
    });

    let writing: Promise<unknown> = Promise.resolve();
    act(() => {
      writing = result.current.writeSettings(port, "2.2.0", { held: HELD, record: credentials });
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
});
