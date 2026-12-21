import { stubBlobReading } from "@/test/blob-reading";
import {
  createCapabilities,
  createFirmwareRelease,
  createFlashAction,
  createIotDevice,
  createIotDeviceDetail,
  readOnlyCapabilities,
} from "@/test/factories";
import type { FakeAmbitBootloader } from "@/test/fake-ambit-bootloader";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ResourceCapabilities } from "@repo/api/domains/authorization/capabilities.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type { BootloaderUnit, FlashPlan, FlashProgress } from "@repo/iot";

import { FlashUnitContent } from "./flash-unit-content";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const FLASH_ID = "22222222-2222-4222-8222-222222222222";
const MAC = "94:a9:90:1c:2b:3d";

const bench = vi.hoisted(() => {
  const sessions: FakeAmbitBootloader[] = [];
  const unit: BootloaderUnit = { chip: "ESP32-C3", mac: "94:a9:90:1c:2b:3d" };
  const partitionTable = new Uint8Array([0xaa, 0x50, 0x01, 0x02]);
  const app: { version?: string } = { version: "1.3.0" };
  return { sessions, unit, partitionTable, app, isSilent: false };
});

/** The unit's ROM bootloader, one fake session per connection, as the flash's own tests use it. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", async () => {
  const { FakeAmbitBootloader } = await import("@/test/fake-ambit-bootloader");

  return {
    EsptoolBootloader: class extends FakeAmbitBootloader {
      constructor() {
        super(bench.partitionTable);
        this.unit = { ...bench.unit };
        this.isSilent = bench.isSilent;
        bench.sessions.push(this);
      }

      async write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void) {
        await super.write(plan, onProgress);
        bench.app.version = "1.4.0";
      }
    },
  };
});

/** The unit's app, which names the version it runs in its hello. */
vi.mock("@/hooks/iot/useBenchFlash/web-serial-access", () => ({
  WebSerialAccess: class {
    read() {
      return Promise.resolve({ version: bench.app.version, printed: "" });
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

const IMAGES: Record<string, Uint8Array<ArrayBuffer>> = {
  "bootloader.bin": new Uint8Array([0xe9, 0x03, 0x02, 0x1f]),
  "partitions.bin": new Uint8Array([0xaa, 0x50, 0x01, 0x02]),
  "boot_app0.bin": new Uint8Array([0xff, 0xff, 0xff, 0xff]),
  "ambit-fw-v1.4.0.bin": new Uint8Array([0xe9, 0x04, 0x02, 0x20]),
};
const OFFSETS: Record<string, string> = {
  "bootloader.bin": "0x0",
  "partitions.bin": "0x8000",
  "boot_app0.bin": "0xe000",
  "ambit-fw-v1.4.0.bin": "0x10000",
};

async function sha256(data: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function manifestBytes() {
  const flash = await Promise.all(
    Object.entries(IMAGES).map(async ([file, data]) => ({
      file,
      offset: OFFSETS[file],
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
  const manifest = await manifestBytes();

  server.mount(contract.iot.downloadIotFirmwareAsset, {
    // The client reads a body as a File only when it sees a length or a file name.
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="asset"',
    },
    body: (call: SpyCall) => {
      const name = String(call.params.asset);
      return octetStream(name === "manifest.json" ? manifest : (IMAGES[name] ?? new Uint8Array()));
    },
  });
}

/**
 * The platform's answers once a device is known: its detail, releases, history and flashes.
 * Mounted before the lookup, whose static path the detail route's pattern would otherwise take.
 */
function serveDevice(device: IotDevice, capabilities: ResourceCapabilities = createCapabilities()) {
  server.mount(contract.iot.getIotDevice, {
    body: createIotDeviceDetail({ ...device, capabilities }),
  });
  const releases = server.mount(contract.iot.listIotFirmwareReleases, {
    body: {
      releases: [
        createFirmwareRelease({ version: "v1.5.0-rc.1", prerelease: true }),
        createFirmwareRelease({ version: "v1.4.0" }),
        createFirmwareRelease({ version: "v1.3.0" }),
      ],
    },
  });
  server.mount(contract.iot.getDeviceFirmwareHistory, { body: { versions: [] } });
  server.mount(contract.iot.listDeviceActions, {
    body: { items: [], page: 1, pageSize: 20, totalPages: 1, totalCount: 0 },
  });
  const row = createFlashAction({ id: FLASH_ID, deviceId: device.id, outcome: "started" });
  const start = server.mount(contract.iot.startDeviceFlash, { body: row });
  const finish = server.mount(contract.iot.finishDeviceFlash, { body: row });

  return { releases, start, finish };
}

const port = {
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

function stubSerial(requestPort = vi.fn(() => Promise.resolve(port))) {
  vi.stubGlobal("navigator", {
    ...navigator,
    serial: { requestPort, getPorts: vi.fn(() => Promise.resolve([])) },
  });
  return requestPort;
}

const benchAmbit = () =>
  createIotDevice({
    id: DEVICE_ID,
    name: "Bench Ambit 7",
    serialNumber: "94A9901C2B3D",
    deviceType: "ambit",
  });

async function chooseThePort() {
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "iot.devices.firmware.flash.choosePort" }));
}

const hasWrittenAnything = () => bench.sessions.some((session) => session.hasWritten);

let restoreBlobReading: () => void;

beforeAll(() => {
  restoreBlobReading = stubBlobReading();
});

afterAll(() => {
  restoreBlobReading();
});

beforeEach(() => {
  bench.sessions.length = 0;
  bench.unit = { chip: "ESP32-C3", mac: MAC };
  bench.app.version = "1.3.0";
  bench.isSilent = false;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("FlashUnitContent", () => {
  it("offers the Ambit as the only family, which the operator names", async () => {
    stubSerial();
    render(<FlashUnitContent />);

    expect(
      screen.getByRole("heading", { name: "iot.devices.flashUnit.title" }),
    ).toBeInTheDocument();
    await userEvent
      .setup()
      .click(screen.getByRole("combobox", { name: "iot.devices.flashUnit.family" }));

    expect(await screen.findAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: "Ambit" })).toBeInTheDocument();
  });

  it("says flashing needs Web Serial and offers no port to choose without it", () => {
    render(<FlashUnitContent />);

    expect(screen.getByText("iot.devices.firmware.flash.noSerial")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "iot.devices.firmware.flash.choosePort" }),
    ).not.toBeInTheDocument();
  });

  it("leaves the page as it was when the port chooser is closed", async () => {
    stubSerial(vi.fn(() => Promise.reject(new Error("No port selected by the user."))));
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(screen.getByText("iot.devices.flashUnit.plugIn")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.choosePort" }),
    ).toBeEnabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(bench.sessions).toEqual([]);
  });

  it("refuses a chip that is not the family's with the flash's sentence, and writes nothing", async () => {
    bench.unit = { chip: "ESP32-S3", mac: "dc:da:0c:11:22:33" };
    const lookup = server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "errors.reason.WRONG_CHIP:ESP32-C3:ESP32-S3",
    );
    expect(bench.sessions.map((session) => session.calls)).toEqual([
      ["identify", "leave", "close"],
    ]);
    expect(hasWrittenAnything()).toBe(false);
    expect(lookup.called).toBe(false);
  });

  it("says the bootloader did not answer, records no flash row and writes nothing", async () => {
    bench.isSilent = true;
    const { start } = serveDevice(benchAmbit());
    stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "errors.reason.BOOTLOADER_NO_ANSWER",
    );
    expect(bench.sessions.map((session) => session.calls)).toEqual([
      ["identify", "leave", "close"],
    ]);
    expect(start.called).toBe(false);
    expect(hasWrittenAnything()).toBe(false);
  });

  it("names the matched device and hosts the flash panel on the chosen port, writing nothing", async () => {
    serveDevice(benchAmbit());
    const lookup = server.mount(contract.iot.lookupIotDevice, { body: { device: benchAmbit() } });
    const requestPort = stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(
      await screen.findByText("iot.devices.flashUnit.matched:Bench Ambit 7"),
    ).toBeInTheDocument();
    expect(lookup.calls[0]?.query).toEqual({ deviceType: "ambit", serialNumber: MAC });
    expect(
      await screen.findByText("iot.devices.firmware.flash.unitRuns:1.3.0"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /iot.devices.flashUnit.openDevice/ })).toHaveAttribute(
      "target",
      "_blank",
    );
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(hasWrittenAnything()).toBe(false);
  });

  it("tells a person who cannot flash the matched device so, with no panel and no start", async () => {
    const { start } = serveDevice(benchAmbit(), readOnlyCapabilities);
    server.mount(contract.iot.lookupIotDevice, { body: { device: benchAmbit() } });
    stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(
      await screen.findByText("iot.devices.flashUnit.mayNotFlash:Bench Ambit 7"),
    ).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.flash.title")).not.toBeInTheDocument();
    expect(start.called).toBe(false);
    expect(hasWrittenAnything()).toBe(false);
  });

  it("offers Register for a unit no device matches, writing nothing", async () => {
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(
      await screen.findByText(`iot.devices.flashUnit.unregistered:${MAC}`),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.devices.flashUnit.register" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.flash.title")).not.toBeInTheDocument();
    expect(hasWrittenAnything()).toBe(false);
  });

  it("says the lookup failed and asks again, writing nothing", async () => {
    const lookup = server.mount(contract.iot.lookupIotDevice, { status: 500 });
    stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(await screen.findByText("iot.devices.unitLookup.failed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iot.devices.flashUnit.register" })).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "iot.devices.unitLookup.retry" }));

    await waitFor(() => expect(lookup.calls).toHaveLength(2));
    expect(hasWrittenAnything()).toBe(false);
  });

  it("registers a unit nobody registered and flashes it on the one port chosen", async () => {
    const created = createIotDevice({
      name: null,
      serialNumber: MAC,
      deviceType: "ambit",
    });
    const { releases, start, finish } = serveDevice(created);
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    const register = server.mount(contract.iot.registerIotDevice, { body: created });
    await serveRelease();
    const requestPort = stubSerial();
    const user = userEvent.setup();
    render(<FlashUnitContent />);

    await chooseThePort();
    await user.click(await screen.findByRole("button", { name: "iot.devices.flashUnit.register" }));
    await user.click(await screen.findByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() => expect(register.called).toBe(true));
    expect(register.body).toMatchObject({ serialNumber: MAC, deviceType: "ambit" });
    const flash = await screen.findByRole("button", {
      name: "iot.devices.firmware.flash.update:v1.4.0",
    });
    expect(releases.params).toEqual({ family: "ambit" });

    await user.click(flash);

    expect(await screen.findByText("iot.devices.firmware.flash.done:1.4.0")).toBeInTheDocument();
    expect(start.params).toMatchObject({ deviceId: created.id });
    expect(start.body).toEqual({ tag: "v1.4.0", version: "1.4.0" });
    expect(finish.body).toEqual({ outcome: "succeeded" });
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(bench.sessions[0]?.calls).toEqual(["identify", "leave", "close"]);
  });
});
