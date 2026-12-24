import { useDeviceRecalibration } from "@/hooks/iot/useDeviceRecalibration/useDeviceRecalibration";
import type {
  BenchHandOver,
  GroupFlashMember,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { releasesNotFound } from "@/test/bench-release";
import { stubBlobReading } from "@/test/blob-reading";
import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createFirmwareRelease,
  createFlashAction,
  createProvenFirmwareRange,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import {
  zFlashAction,
  zFlashWritten,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { FlashAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { FlashPlan, FlashProgress } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { useSittingFlash } from "./useSittingFlash";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const FLASH_ID = "22222222-2222-4222-8222-222222222222";
const SERIAL = "94A9901C2B3D";

const bench = vi.hoisted(() => ({
  partitionTable: new Uint8Array([0xaa, 0x50, 0x01, 0x02]),
  version: "1.3.0",
  clock: 0,
}));

/** The unit's ROM bootloader; a write leaves it running the release. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", async () => {
  const { FakeAmbitBootloader } = await import("@/test/fake-ambit-bootloader");

  return {
    EsptoolBootloader: class extends FakeAmbitBootloader {
      constructor() {
        super(bench.partitionTable);
      }

      async write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void) {
        await super.write(plan, onProgress);
        bench.version = "1.4.0";
      }
    },
  };
});

/** The bench's ports: the unit answers on the port it was flashed on, with what it runs. */
vi.mock("@/hooks/iot/useBenchFlash/web-serial-access", () => ({
  WebSerialAccess: class {
    read() {
      return Promise.resolve({ version: bench.version, printed: "" });
    }
    grantedPorts() {
      return Promise.resolve([]);
    }
    pause(ms: number) {
      bench.clock += ms;
      return Promise.resolve();
    }
    now() {
      return bench.clock;
    }
  },
}));

const IMAGES: Record<string, { offset: string; data: Uint8Array<ArrayBuffer> }> = {
  "bootloader.bin": { offset: "0x0", data: new Uint8Array([0xe9, 0x03, 0x02, 0x1f]) },
  "partitions.bin": { offset: "0x8000", data: new Uint8Array([0xaa, 0x50, 0x01, 0x02]) },
  "boot_app0.bin": { offset: "0xe000", data: new Uint8Array([0xff, 0xff, 0xff, 0xff]) },
  "ambit-fw-v1.4.0.bin": { offset: "0x10000", data: new Uint8Array([0xe9, 0x04, 0x02, 0x20]) },
};

const V140 = createFirmwareRelease({ version: "v1.4.0" });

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

  server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [V140] } });
  return server.mount(contract.iot.downloadIotFirmwareAsset, {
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

const unitOn = (port: SerialPort): GroupFlashMember => ({
  deviceId: DEVICE_ID,
  serialNumber: SERIAL,
  family: "ambit",
  unitId: "unit-1",
  unitSerial: SERIAL,
  source: { kind: "serial", port },
  release: { kind: "picked", release: V140, isDefault: true },
  reported: "1.3.0",
  storage: { kind: "declared", formats: null },
});

const HAND_OVER: BenchHandOver = {
  isConnected: () => true,
  close: () => Promise.resolve(),
  reopen: () => Promise.resolve(),
  remove: () => Promise.resolve(),
};

let restoreBlobReading: () => void;

beforeAll(() => {
  restoreBlobReading = stubBlobReading();
});

afterAll(() => {
  restoreBlobReading();
});

beforeEach(() => {
  bench.version = "1.3.0";
  bench.clock = 0;
});

describe("useSittingFlash", () => {
  it("flashes a unit with the newest release, records the flash row on its device and hands its port back", async () => {
    await serveRelease();
    const row = createFlashAction({ id: FLASH_ID, deviceId: DEVICE_ID, outcome: "started" });
    const start = server.mount(contract.iot.startDeviceFlash, { body: row });
    const finish = server.mount(contract.iot.finishDeviceFlash, { body: row });
    const port = fakePort();
    const close = vi.fn(() => Promise.resolve());
    const reopen = vi.fn((_unitId: string, _port?: SerialPort) => Promise.resolve());
    const handOver: BenchHandOver = { ...HAND_OVER, close, reopen };
    const { result } = renderHook(() => useSittingFlash("ambit", { enabled: true }));
    await waitFor(() => {
      expect(result.current.release).toEqual(V140);
    });

    const ended = await act(() => result.current.flash(unitOn(port), handOver));

    expect(ended).toEqual({ kind: "succeeded", version: "1.4.0" });
    expect(start.params).toMatchObject({ deviceId: DEVICE_ID });
    expect(start.body).toEqual({ tag: "v1.4.0", version: "1.4.0" });
    expect(finish.body).toEqual({ outcome: "succeeded" });
    expect(close).toHaveBeenCalledWith("unit-1");
    expect(reopen).toHaveBeenCalledWith("unit-1", port);
    expect(result.current.isFlashing).toBe(false);
  });

  it("reads the release's files once for every unit of the sitting", async () => {
    const downloads = await serveRelease();
    const row = createFlashAction({ id: FLASH_ID, deviceId: DEVICE_ID, outcome: "started" });
    server.mount(contract.iot.startDeviceFlash, { body: row });
    server.mount(contract.iot.finishDeviceFlash, { body: row });
    const { result } = renderHook(() => useSittingFlash("ambit", { enabled: true }));
    await waitFor(() => {
      expect(result.current.release).toEqual(V140);
    });

    await act(() => result.current.flash(unitOn(fakePort()), HAND_OVER));
    bench.version = "1.3.0";
    const second = await act(() => result.current.flash(unitOn(fakePort()), HAND_OVER));

    expect(second).toEqual({ kind: "succeeded", version: "1.4.0" });
    expect(downloads.calls.map((call) => call.params.asset).toSorted()).toEqual(
      ["manifest.json", ...Object.keys(IMAGES)].toSorted(),
    );
  });

  it("flashes nothing of a family whose releases the server cannot serve, and asks once", async () => {
    const releases = server.mount(
      contract.iot.listIotFirmwareReleases,
      releasesNotFound("NOT_FOUND"),
    );
    const { result } = renderHook(() => useSittingFlash("ambit", { enabled: true }));

    await waitFor(() => {
      expect(result.current.eligibility).toEqual({ kind: "ineligible", reason: "noFirmware" });
    });

    expect(releases.calls).toHaveLength(1);
    expect(result.current).toMatchObject({
      flashFamily: undefined,
      isReleasesLoading: false,
      isReleasesError: false,
      release: null,
    });
  });

  it("reads the releases again when the server could not read GitHub, and says they were not read", async () => {
    const releases = server.mount(
      contract.iot.listIotFirmwareReleases,
      releasesNotFound("GITHUB_RELEASES_FAILED"),
    );
    const { result } = renderHook(() => useSittingFlash("ambit", { enabled: true }));

    await waitFor(() => {
      expect(result.current.isReleasesError).toBe(true);
    });

    expect(releases.callCount).toBeGreaterThan(1);
    expect(result.current).toMatchObject({
      flashFamily: "ambit",
      eligibility: { kind: "eligible", family: "ambit" },
      release: null,
    });
  });

  it("prepares no Ambytes, and reads no release for them", async () => {
    const releases = server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [] } });
    const { result } = renderHook(() => useSittingFlash("ambyte", { enabled: true }));

    await waitFor(() => {
      expect(result.current).toMatchObject({
        eligibility: { kind: "ineligible", reason: "preparedInGroup" },
        flashFamily: undefined,
        isReleasesLoading: false,
        release: null,
      });
    });
    expect(releases.called).toBe(false);
  });

  // A group's flash writes its row through the same run and flasher.
  it("leaves a flash that marks a calibration made for the firmware before it", async () => {
    await serveRelease();
    const flashes: FlashAction[] = [];
    server.mount(contract.iot.startDeviceFlash, {
      body: ({ body }: SpyCall) => {
        const written = zFlashWritten.parse(body);
        const row = createFlashAction({ id: FLASH_ID, deviceId: DEVICE_ID, written });
        flashes.push({ ...row, outcome: "started", finishedAt: null });
        return flashes[0];
      },
    });
    server.mount(contract.iot.finishDeviceFlash, {
      body: ({ body }: SpyCall) => {
        const { outcome } = zFlashAction.pick({ outcome: true }).parse(body);
        flashes[0] = { ...flashes[0], outcome, finishedAt: "2026-12-02T10:00:00.000Z" };
        return flashes[0];
      },
    });
    server.mount(contract.iot.listDeviceActions, {
      body: () => ({
        items: flashes,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        totalCount: flashes.length,
      }),
    });
    const firmwareRange = createProvenFirmwareRange({ maxFirmwareVersion: "1.3.0" });
    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({
        deviceId: DEVICE_ID,
        blocks: { par: createActiveCalibrationBlock({ firmwareRange }) },
        benchFirmware: { version: "1.3.0", reportedAt: "2026-12-01T10:00:00.000Z" },
      }),
    });
    const { result } = renderHook(() => ({
      sitting: useSittingFlash("ambit", { enabled: true }),
      recalibration: useDeviceRecalibration(DEVICE_ID, "ambit"),
    }));
    await waitFor(() => {
      expect(result.current.sitting.release).toEqual(V140);
      expect(result.current.recalibration).toMatchObject({ firmware: "1.3.0", blocks: [] });
    });

    await act(() => result.current.sitting.flash(unitOn(fakePort()), HAND_OVER));

    await waitFor(() => {
      expect(result.current.recalibration).toMatchObject({
        firmware: "1.4.0",
        blocks: [{ name: "par" }],
      });
    });
  });
});
