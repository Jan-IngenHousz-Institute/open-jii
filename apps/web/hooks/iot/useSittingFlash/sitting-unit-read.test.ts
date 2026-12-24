import { SERIAL_ACCESS } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { UnitReply } from "@/hooks/iot/useBenchFlash/web-serial-access";
import type {
  BenchHandOver,
  GroupFlashMember,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { ambyteBundle, ambyteImages } from "@/test/bench-release";
import { stubBlobReading } from "@/test/blob-reading";
import { createFirmwareRelease, createFlashAction } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type * as IotModule from "@repo/iot";
import type { BootloaderUnit, FlashPlan, FlashProgress } from "@repo/iot";
import { AppImageSigner, buildAppImage } from "@repo/iot/flash/testing/signed-app-image";
import type { SerialPort } from "@repo/iot/transport/web";

import { SittingUnitRead } from "./sitting-unit-read";
import { useSittingFlash } from "./useSittingFlash";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const FLASH_ID = "22222222-2222-4222-8222-222222222222";
const MAC = "94:a9:90:1c:2b:3d";
const ERASED = "ESP-ROM:esp32s3-20210327\r\ninvalid header: 0xffffffff\r\n";

const trusted = vi.hoisted((): string[] => []);

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<typeof IotModule>()),
  AMBYTE_RELEASE_KEY_DIGESTS: trusted,
}));

const bench = vi.hoisted(() => {
  const state: {
    /** The port the unit is on; its reset moves it to `returnsOn`. */
    port?: unknown;
    returnsOn?: unknown;
    chip: string;
    partitionTable: Uint8Array;
    writes: number;
    clock: number;
  } = { chip: "ESP32-S3", partitionTable: new Uint8Array(), writes: 0, clock: 0 };
  return state;
});

/** An Ambyte's ROM bootloader, answering on the port its unit is on. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", async () => {
  const { FakeAmbitBootloader } = await import("@/test/fake-ambit-bootloader");

  return {
    EsptoolBootloader: class extends FakeAmbitBootloader {
      unit: BootloaderUnit = { chip: bench.chip, mac: MAC };

      constructor(port: unknown) {
        super(bench.partitionTable);
        this.isSilent = port !== bench.port;
      }

      async write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void) {
        bench.writes += 1;
        await super.write(plan, onProgress);
      }

      leave() {
        bench.port = bench.returnsOn ?? bench.port;
        return super.leave();
      }
    },
  };
});

const V140 = createFirmwareRelease({
  version: "v1.4.0",
  assets: [
    {
      name: "ambyte-iot-v1.4.0.zip",
      sizeBytes: 1024,
      downloadUrl: "https://example.org/ambyte-iot-v1.4.0.zip",
    },
  ],
});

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

/** The bench's ports: only the one the unit is on opens, and `says` is what it prints there. */
function plug(port: SerialPort, granted: SerialPort[], says: () => UnitReply) {
  bench.port = port;
  const access = SERIAL_ACCESS.ambyte;
  vi.spyOn(access, "grantedPorts").mockImplementation(() =>
    Promise.resolve(granted.filter((candidate) => candidate === port || candidate === bench.port)),
  );
  vi.spyOn(access, "now").mockImplementation(() => bench.clock);
  vi.spyOn(access, "pause").mockImplementation((ms) => {
    bench.clock += ms;
    return Promise.resolve();
  });
  return vi
    .spyOn(access, "read")
    .mockImplementation((asked) => Promise.resolve(asked === bench.port ? says() : undefined));
}

/** Reads the unit as the tray does, and gives it to the flash as its device. */
async function readMember(port: SerialPort): Promise<GroupFlashMember> {
  const read = await new SittingUnitRead("ambyte", port).run();
  if (read.status !== "read") throw new Error(`The unit is ${read.status}`);

  return {
    deviceId: DEVICE_ID,
    serialNumber: read.mac,
    family: "ambyte",
    unitId: "bootloader",
    source: { kind: "serial", port: read.port },
    release: { kind: "picked", release: V140, isDefault: true },
    reported: read.reported,
    storage: read.storage,
  };
}

function handOver() {
  const reopen = vi.fn((_unitId: string, _port?: SerialPort) => Promise.resolve());
  const hands: BenchHandOver = {
    isConnected: () => true,
    close: () => Promise.resolve(),
    reopen,
    remove: () => Promise.resolve(),
  };
  return { hands, reopen };
}

async function openSitting() {
  const { result } = renderHook(() => useSittingFlash("ambyte", { enabled: true }));
  await waitFor(() => {
    expect(result.current.release).toEqual(V140);
  });
  return result;
}

let restoreBlobReading: () => void;
let signer: AppImageSigner;

beforeAll(async () => {
  restoreBlobReading = stubBlobReading();
  signer = await AppImageSigner.create();
  trusted.push(signer.keyDigest);
});

afterAll(() => {
  restoreBlobReading();
});

describe("an Ambyte of a sitting that answered nothing", () => {
  beforeEach(async () => {
    bench.returnsOn = undefined;
    bench.chip = "ESP32-S3";
    bench.partitionTable = new Uint8Array();
    bench.writes = 0;
    bench.clock = 0;

    const bundle = ambyteBundle(
      ambyteImages(await signer.sign(await buildAppImage({ version: "1.4.0" }))),
    );
    const row = createFlashAction({ id: FLASH_ID, deviceId: DEVICE_ID, outcome: "started" });
    server.mount(contract.iot.startDeviceFlash, { body: row });
    server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [V140] } });
    server.mount(contract.iot.downloadIotFirmwareAsset, {
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": 'attachment; filename="asset"',
      },
      body: () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bundle);
            controller.close();
          },
        }),
    });
  });

  function serveFinish() {
    return server.mount(contract.iot.finishDeviceFlash, {
      body: createFlashAction({ id: FLASH_ID, deviceId: DEVICE_ID }),
    });
  }

  it("is flashed when its boot ROM says its flash is erased, on the port its reset left it on", async () => {
    const finish = serveFinish();
    const port = fakePort();
    const returned = fakePort();
    bench.returnsOn = returned;
    plug(port, [port, returned], () =>
      bench.writes === 0
        ? { printed: ERASED, storage: { kind: "blank" } }
        : { version: "1.4.0", printed: "" },
    );
    const { hands, reopen } = handOver();
    const sitting = await openSitting();

    const member = await readMember(port);
    const ended = await act(() => sitting.current.flash(member, hands));

    expect(member.serialNumber).toBe(MAC);
    expect(ended).toEqual({ kind: "succeeded", version: "1.4.0" });
    expect(bench.writes).toBe(1);
    expect(finish.body).toEqual({ outcome: "succeeded" });
    expect(reopen).toHaveBeenCalledWith("bootloader", returned);
  });

  it("is refused while it only stays silent, with nothing written", async () => {
    const finish = serveFinish();
    const port = fakePort();
    plug(port, [port], () => ({ printed: "", storage: { kind: "unknown" }, isSilent: true }));
    const sitting = await openSitting();

    const member = await readMember(port);
    const ended = await act(() => sitting.current.flash(member, handOver().hands));

    expect(ended).toMatchObject({ kind: "failed", reason: { code: "UNIT_STORAGE_UNKNOWN" } });
    expect(finish.body).toMatchObject({ failure: { code: "UNIT_STORAGE_UNKNOWN" } });
    expect(bench.writes).toBe(0);
  });

  it("is refused when it says its flash is erased over a partition table that is not", async () => {
    serveFinish();
    bench.partitionTable = new Uint8Array([0xaa, 0x50, 0x01, 0x02]);
    const port = fakePort();
    plug(port, [port], () => ({ printed: ERASED, storage: { kind: "blank" } }));
    const sitting = await openSitting();

    const member = await readMember(port);
    const ended = await act(() => sitting.current.flash(member, handOver().hands));

    expect(ended).toMatchObject({ kind: "failed", step: "check_storage" });
    expect(bench.writes).toBe(0);
  });

  it("is not asked what it runs when it is of another family", async () => {
    const port = fakePort();
    bench.port = port;
    bench.chip = "ESP32-C3";
    const read = vi.spyOn(SERIAL_ACCESS.minipar, "read");

    const unit = await new SittingUnitRead("minipar", port).run();

    expect(unit).toEqual({
      status: "read",
      mac: MAC,
      port,
      reported: undefined,
      storage: { kind: "unknown" },
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("is left alone when it names the picked release once it is back from its reset", async () => {
    const port = fakePort();
    plug(port, [port], () => ({
      version: "1.4.0",
      printed: "",
      storage: { kind: "declared", formats: null },
    }));
    const sitting = await openSitting();

    const member = await readMember(port);
    const ended = await act(() => sitting.current.flash(member, handOver().hands));

    expect(ended).toMatchObject({ kind: "skipped", reason: { code: "ALREADY_ON_RELEASE" } });
    expect(bench.writes).toBe(0);
  });
});
