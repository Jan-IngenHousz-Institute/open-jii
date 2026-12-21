import { stubBlobReading } from "@/test/blob-reading";
import { createFirmwareRelease, createFlashAction } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { BootloaderUnit, FlashPlan } from "@repo/iot";
import { Md5 } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { useBenchFlash } from "./useBenchFlash";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const FLASH_ID = "22222222-2222-4222-8222-222222222222";
const SERIAL = "94A9901C2B3D";

const unit = vi.hoisted(() => {
  const state: { mac: string; version?: string; memory: Map<number, Uint8Array> } = {
    mac: "94:a9:90:1c:2b:3d",
    version: "1.3.0",
    memory: new Map(),
  };
  return state;
});

/** The ROM bootloader of the unit on the port, keeping the flash it was written. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", () => ({
  EsptoolBootloader: class {
    connect(): Promise<BootloaderUnit> {
      return Promise.resolve({ chip: "ESP32-C3", mac: unit.mac });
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
      unit.version = "1.4.0";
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
      return Promise.resolve({ version: unit.version, printed: "" });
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
  unit.mac = "94:a9:90:1c:2b:3d";
  unit.version = "1.3.0";
  unit.memory.clear();
  unit.memory.set(0x8000, PARTITION_TABLE);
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
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL }),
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
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL }),
    );

    await act(() => result.current.connect());

    expect(result.current.state).toEqual({ kind: "ready", port, reported: null });
  });

  it("records nothing when the person closes the port chooser", async () => {
    const assets = await serveRelease();
    const record = serveRecord();
    stubSerial(() => Promise.reject(new Error("No port selected by the user.")));
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL }),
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
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL }),
    );

    await act(() => result.current.connect());
    await act(() => result.current.flash(port, createFirmwareRelease({ version: "v1.4.0-rc.3" })));

    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(result.current.state).toEqual({ kind: "done", version: "1.4.0" });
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
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL }, handed),
    );

    expect(result.current.state).toEqual({ kind: "readingUnit" });
    await waitFor(() =>
      expect(result.current.state).toEqual({ kind: "ready", port, reported: "1.3.0" }),
    );

    await act(() => result.current.flash(port, createFirmwareRelease({ version: "v1.4.0" })));

    expect(result.current.state).toEqual({ kind: "done", version: "1.4.0" });
    expect(record.finish.params).toMatchObject({ deviceId: DEVICE_ID });
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("finishes the row as failed when the unit on the port is another one", async () => {
    await serveRelease();
    const record = serveRecord();
    unit.mac = "94:a9:90:1c:2b:3e";
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL }),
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
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL }),
    );

    await act(() => result.current.flash(port, createFirmwareRelease()));

    expect(result.current.state).toEqual({ kind: "notStarted", reason: "releaseUnreadable" });
    expect(record.start.called).toBe(false);
  });

  it("writes nothing when the flash cannot be recorded", async () => {
    await serveRelease();
    server.mount(contract.iot.startDeviceFlash, { status: 403 });
    const { result } = renderHook(() =>
      useBenchFlash({ deviceId: DEVICE_ID, serialNumber: SERIAL }),
    );

    await act(() => result.current.flash(port, createFirmwareRelease()));

    expect(result.current.state).toEqual({ kind: "notStarted", reason: "recordRefused" });
    expect(unit.memory.has(0x0)).toBe(false);
  });
});
