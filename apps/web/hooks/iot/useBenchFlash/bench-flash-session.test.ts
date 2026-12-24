import { ambyteImages, checkedRelease } from "@/test/bench-release";
import { createFlashAction } from "@/test/factories";
import { server } from "@/test/msw/server";
import { ORPCError } from "@orpc/client";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type * as IotModule from "@repo/iot";
import { AppImageSigner, buildAppImage } from "@repo/iot/flash/testing/signed-app-image";
import type { SerialPort } from "@repo/iot/transport/web";

import type { BenchFlashResult, KeptRelease } from "./bench-flash";
import { BenchFlashSession } from "./bench-flash-session";
import type { FlashTarget } from "./bench-flash-session";
import type { CheckedRelease } from "./checked-release";
import type { SerialAccess } from "./web-serial-access";

const { trusted, bootloader } = vi.hoisted(() => {
  const digests: string[] = [];
  return { trusted: digests, bootloader: { connects: 0 } };
});

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<typeof IotModule>()),
  AMBYTE_RELEASE_KEY_DIGESTS: trusted,
}));

/** A bootloader that never answers, so a session ends at its first step on the port. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", () => ({
  EsptoolBootloader: class {
    connect() {
      bootloader.connects += 1;
      return Promise.reject(new Error("No answer"));
    }
    leave() {
      return Promise.resolve();
    }
    close() {
      return Promise.resolve();
    }
  },
}));

const TARGET: FlashTarget = {
  deviceId: "11111111-1111-4111-8111-111111111111",
  serialNumber: "94A9901C2B3D",
  family: "ambyte",
};

const PORT: SerialPort = {
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

const ACCESS: SerialAccess = {
  read: () => Promise.resolve(undefined),
  grantedPorts: () => Promise.resolve([]),
  pause: () => Promise.resolve(),
  now: () => 0,
};

const KEPT: KeptRelease = { keeps: "2.3.0" };

const NO_ANSWER: BenchFlashResult = {
  outcome: "failed",
  failure: { step: "connect", code: "BOOTLOADER_NO_ANSWER", values: {} },
};

const start = vi.fn<() => Promise<void>>();
const finish = vi.fn<(result: BenchFlashResult) => Promise<void>>();

async function run(release: CheckedRelease | KeptRelease) {
  const session = await BenchFlashSession.open({
    target: TARGET,
    port: PORT,
    unitSerial: undefined,
    release,
    settings: {
      held: {
        thingName: "ambyte_94A9901C2B3D",
        issuedWriteId: "write-1",
        networkName: "JII-Field",
        image: { name: "settings", offset: 0x9000, data: new Uint8Array([1, 2, 3]) },
      },
      record: { start, finish },
    },
    access: ACCESS,
    onStage: () => undefined,
    onProgress: () => undefined,
    onRoute: () => undefined,
  });
  return session.run();
}

let release: CheckedRelease;

beforeAll(async () => {
  const signer = await AppImageSigner.create();
  trusted.push(signer.keyDigest);

  const app = await signer.sign(await buildAppImage({ version: "2.3.0" }));
  release = await checkedRelease({ family: "ambyte", images: ambyteImages(app), version: "2.3.0" });
});

beforeEach(() => {
  bootloader.connects = 0;
  start.mockReset().mockResolvedValue();
  finish.mockReset().mockResolvedValue();
});

describe("BenchFlashSession", () => {
  it("returns how the flash ended once every row took its result", async () => {
    await expect(run(KEPT)).resolves.toEqual({
      hasStarted: true,
      result: NO_ANSWER,
      isUnrecorded: false,
      isImageOutdated: false,
    });

    expect(finish.mock.calls).toEqual([[NO_ANSWER]]);
  });

  it("returns how the flash ended for a row that could not take it", async () => {
    finish.mockRejectedValue(new Error("Offline"));

    await expect(run(KEPT)).resolves.toEqual({
      hasStarted: true,
      result: NO_ANSWER,
      isUnrecorded: true,
      isImageOutdated: false,
    });
  });

  it("says a flash has not started once a row is refused, and fails the row before it", async () => {
    server.mount(contract.iot.startDeviceFlash, { body: createFlashAction(), status: 403 });

    await expect(run(release)).resolves.toEqual({
      hasStarted: false,
      result: undefined,
      isUnrecorded: false,
      isImageOutdated: false,
    });

    expect(finish).toHaveBeenCalledExactlyOnceWith({
      outcome: "failed",
      failure: { step: "record", code: "RECORD_REFUSED", values: {} },
    });
    expect(bootloader.connects).toBe(0);
  });

  it("runs on its port until its rows are filed, however it ends, and on no other", async () => {
    const seen: boolean[] = [];
    const look = () => {
      seen.push(BenchFlashSession.isRunningOn(PORT), BenchFlashSession.isRunningOn({ ...PORT }));
      return Promise.resolve();
    };
    start.mockImplementation(look);
    finish.mockImplementation(look);

    await run(KEPT);

    expect(seen).toEqual([true, false, true, false]);
    expect(BenchFlashSession.isRunningOn(PORT)).toBe(false);
  });

  it("says the held image is outdated once its certificate was replaced, and connects to no unit", async () => {
    start.mockRejectedValue(
      new ORPCError("BAD_REQUEST", { data: { code: "CREDENTIALS_REPLACED", details: {} } }),
    );

    await expect(run(KEPT)).resolves.toMatchObject({ hasStarted: false, isImageOutdated: true });

    expect(bootloader.connects).toBe(0);
  });
});
