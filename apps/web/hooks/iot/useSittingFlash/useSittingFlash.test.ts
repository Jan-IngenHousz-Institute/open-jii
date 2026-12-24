import type {
  BenchHandOver,
  GroupFlashMember,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { stubBlobReading } from "@/test/blob-reading";
import { createFirmwareRelease, createFlashAction } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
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
  server.mount(contract.iot.downloadIotFirmwareAsset, {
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
    const handOver: BenchHandOver = {
      isConnected: () => true,
      close,
      reopen,
      remove: () => Promise.resolve(),
    };
    const { result } = renderHook(() =>
      useSittingFlash("ambit", { enabled: true, deviceId: null }),
    );
    await waitFor(() => {
      expect(result.current.release).toEqual(V140);
    });
    const member: GroupFlashMember = {
      deviceId: DEVICE_ID,
      serialNumber: SERIAL,
      family: "ambit",
      unitId: "unit-1",
      source: { kind: "serial", port },
      release: { kind: "picked", release: V140, isDefault: true },
      reported: "1.3.0",
      storage: { kind: "declared", formats: null },
    };

    const ended = await act(() => result.current.flash(member, handOver));

    expect(ended).toEqual({ kind: "succeeded", version: "1.4.0" });
    expect(start.params).toMatchObject({ deviceId: DEVICE_ID });
    expect(start.body).toEqual({ tag: "v1.4.0", version: "1.4.0" });
    expect(finish.body).toEqual({ outcome: "succeeded" });
    expect(close).toHaveBeenCalledWith("unit-1");
    expect(reopen).toHaveBeenCalledWith("unit-1", port);
    expect(result.current.isFlashing).toBe(false);
  });
});
