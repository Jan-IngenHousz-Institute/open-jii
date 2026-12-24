import { ShortcutsRoot } from "@/components/shortcuts/shortcuts-root";
import { BenchFlashSession } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import type { FamilyAnswer } from "@/hooks/iot/useBenchFlash/web-serial-access";
import { ambyteBundle, ambyteImages } from "@/test/bench-release";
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
import { fireEvent, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import posthog from "posthog-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import DevicesLayout from "~/app/[locale]/platform/devices/layout";

import { contract } from "@repo/api/contract";
import type { ResourceCapabilities } from "@repo/api/domains/authorization/capabilities.schema";
import type {
  FlashAction,
  FlashWritten,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { serialsMatch } from "@repo/api/domains/iot/iot.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type * as IotModule from "@repo/iot";
import type {
  AmbyteIdentity,
  AmbyteWifiReading,
  BootloaderUnit,
  FlashPlan,
  FlashProgress,
} from "@repo/iot";
import { AppImageSigner, buildAppImage } from "@repo/iot/flash/testing/signed-app-image";
import type { SerialPort } from "@repo/iot/transport/web";
import { SidebarProvider } from "@repo/ui/components/sidebar";
import { toast } from "@repo/ui/hooks/use-toast";

import { FlashUnitContent } from "./flash-unit-content";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const FLASH_ID = "22222222-2222-4222-8222-222222222222";
const MAC = "94:a9:90:1c:2b:3d";

const trusted = vi.hoisted((): string[] => []);

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<typeof IotModule>()),
  AMBYTE_RELEASE_KEY_DIGESTS: trusted,
}));

const bench = vi.hoisted(() => {
  const state: {
    sessions: FakeAmbitBootloader[];
    /** The port each bootloader session ran on, in order. */
    sessionPorts: unknown[];
    unit: BootloaderUnit;
    partitionTable: Uint8Array;
    app: { version?: string };
    isSilent: boolean;
    /** The ports a read opens, each from the bench clock's time given. */
    onBus: Map<unknown, number>;
    granted: unknown[];
    /** Other Ambits on the bench, by port, with the version each runs. */
    others: Map<unknown, string>;
    /** What the unit's app says before its bootloader is entered, or why its port did not open. */
    hello: FamilyAnswer | Promise<FamilyAnswer>;
    /** Every port a read asked. */
    asked: unknown[];
    clock: number;
    isClockRunning: boolean;
    /** What the unit's reset out of its bootloader does to its port. */
    afterReset: () => void;
    /** An Ambyte's `identity` answer, alongside the version it names. */
    identity?: AmbyteIdentity;
    /** Each epoch an Ambyte's clock was set to. */
    clockSetTo: number[];
    /** Holds a write back until it resolves. */
    writing: Promise<void>;
  } = {
    sessions: [],
    sessionPorts: [],
    unit: { chip: "ESP32-C3", mac: "94:a9:90:1c:2b:3d" },
    partitionTable: new Uint8Array([0xaa, 0x50, 0x01, 0x02]),
    app: { version: "1.3.0" },
    isSilent: false,
    onBus: new Map(),
    granted: [],
    others: new Map(),
    hello: { kind: "asked" },
    asked: [],
    clock: 0,
    isClockRunning: true,
    afterReset: () => undefined,
    clockSetTo: [],
    writing: Promise.resolve(),
  };
  return state;
});

/** The unit's ROM bootloader, one fake session per connection, as the flash's own tests use it. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", async () => {
  const { FakeAmbitBootloader } = await import("@/test/fake-ambit-bootloader");

  return {
    EsptoolBootloader: class extends FakeAmbitBootloader {
      constructor(port: unknown) {
        super(bench.partitionTable);
        this.unit = { ...bench.unit };
        this.isSilent = bench.isSilent;
        bench.sessions.push(this);
        bench.sessionPorts.push(port);
      }

      async write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void) {
        await super.write(plan, onProgress);
        await bench.writing;
        bench.app.version = "1.4.0";
      }

      async leave() {
        await super.leave();
        bench.afterReset();
      }
    },
  };
});

/** The bench's ports, and the unit's app on them, which names the version it runs in its hello. */
vi.mock("@/hooks/iot/useBenchFlash/web-serial-access", () => ({
  WebSerialAccess: class {
    read(port: unknown) {
      const backAt = bench.onBus.get(port);
      const isBack = backAt !== undefined && bench.clock >= backAt;
      if (!isBack) {
        return Promise.resolve(undefined);
      }

      bench.asked.push(port);
      const version = bench.others.get(port) ?? bench.app.version;
      const identity = bench.identity && { ...bench.identity, firmware: version ?? null };
      const storage = identity && { kind: "declared", formats: identity.storage };
      const serial = version === undefined ? undefined : bench.unit.mac;
      return Promise.resolve({ version, serial, printed: "", identity, storage });
    }
    static askFamily() {
      return Promise.resolve(bench.hello);
    }
    static grantedPorts() {
      return Promise.resolve([...bench.granted]);
    }
    grantedPorts() {
      return Promise.resolve([...bench.granted]);
    }
    pause(ms: number) {
      bench.clock += bench.isClockRunning ? ms : 0;
      // A real turn of the event loop, so the page renders between attempts.
      return new Promise<void>((resolve) => setTimeout(resolve, 1));
    }
    now() {
      return bench.clock;
    }
  },
}));

/** The restarted Ambyte's console, where the flash sets its clock. */
vi.mock("@/hooks/iot/useBenchFlash/serial-ambyte-clock", () => ({
  SerialAmbyteClock: class {
    set(epochSeconds: number) {
      bench.clockSetTo.push(epochSeconds);
      return Promise.resolve({ epochSeconds, utc: "2026-12-22 20:00:00" });
    }
  },
}));

/** The same console, asked whether the unit joined its Wi-Fi. */
vi.mock("@/hooks/iot/useBenchFlash/serial-ambyte-wifi", () => ({
  SerialAmbyteWifi: class {
    during<T>(work: (ask: () => Promise<AmbyteWifiReading>) => Promise<T>) {
      return work(() => Promise.resolve({ connected: true, provisioned: true }));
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

/** An ESP32 on USB Serial/JTAG: every one on the bench has the same ids. */
const benchPort = (): SerialPort => ({
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
});

const port = benchPort();
/** The unit's port after a reset, when the browser hands it back as another object. */
const twin = benchPort();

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

/** A registered Ambit on the port, whose unit is identified and then reset out. */
function serveMatchedAmbit() {
  const served = serveDevice(benchAmbit());
  server.mount(contract.iot.lookupIotDevice, { body: { device: benchAmbit() } });
  return served;
}

const FLASH_BUTTON = { name: "iot.devices.firmware.flash.update:v1.4.0" };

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
  bench.sessionPorts.length = 0;
  bench.unit = { chip: "ESP32-C3", mac: MAC };
  bench.app.version = "1.3.0";
  bench.isSilent = false;
  bench.onBus = new Map([[port, 0]]);
  bench.granted = [port];
  bench.others.clear();
  bench.hello = { kind: "asked" };
  bench.asked.length = 0;
  bench.clock = 0;
  bench.isClockRunning = true;
  bench.afterReset = () => undefined;
  bench.identity = undefined;
  bench.clockSetTo.length = 0;
  bench.writing = Promise.resolve();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("FlashUnitContent", () => {
  it("offers each family flashed at a bench, which the operator names", async () => {
    stubSerial();
    render(<FlashUnitContent />);

    expect(
      screen.getByRole("heading", { name: "iot.devices.flashUnit.title" }),
    ).toBeInTheDocument();
    await userEvent
      .setup()
      .click(screen.getByRole("combobox", { name: "iot.devices.flashUnit.family" }));

    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "MiniPAR",
      "Ambit",
      "Ambyte",
    ]);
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

  it("refuses a MiniPAR while Ambit is chosen, before its bootloader and Register, and goes on with it as a MiniPAR", async () => {
    bench.hello = { kind: "asked", family: "minipar" };
    const lookup = server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    const requestPort = stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "iot.devices.flashUnit.otherFamily:MiniPAR:Ambit",
    );
    expect(bench.sessions).toEqual([]);
    expect(lookup.called).toBe(false);
    expect(
      screen.queryByRole("button", { name: "iot.devices.flashUnit.register" }),
    ).not.toBeInTheDocument();

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "iot.devices.flashUnit.goOnAs:MiniPAR" }));

    expect(
      await screen.findByText(`iot.devices.flashUnit.unregistered:${MAC}`),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "iot.devices.flashUnit.family" }),
    ).toHaveTextContent("MiniPAR");
    expect(bench.sessions).toHaveLength(1);
    expect(requestPort).toHaveBeenCalledTimes(1);
  });

  it("holds the family while a unit is identified, until it is refused or found", async () => {
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    stubSerial();
    render(<FlashUnitContent />);
    const family = screen.getByRole("combobox", { name: "iot.devices.flashUnit.family" });

    const refused = Promise.withResolvers<FamilyAnswer>();
    bench.hello = refused.promise;
    await chooseThePort();
    expect(await screen.findByText("iot.devices.flashUnit.identifying")).toBeInTheDocument();
    await waitFor(() => expect(family).toBeDisabled());

    refused.resolve({ kind: "asked", family: "minipar" });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(family).toBeEnabled());

    const found = Promise.withResolvers<FamilyAnswer>();
    bench.hello = found.promise;
    await chooseThePort();
    expect(await screen.findByText("iot.devices.flashUnit.identifying")).toBeInTheDocument();
    await waitFor(() => expect(family).toBeDisabled());

    found.resolve({ kind: "asked", family: "ambit" });
    expect(
      await screen.findByText(`iot.devices.flashUnit.unregistered:${MAC}`),
    ).toBeInTheDocument();
    await waitFor(() => expect(family).toBeEnabled());
  });

  it("offers nothing to go on with for a MultispeQ, which is not flashed here", async () => {
    bench.hello = { kind: "asked", family: "multispeq" };
    stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "iot.devices.flashUnit.otherFamilyNotFlashed:MultispeQ",
    );
    expect(screen.queryByRole("button", { name: /goOnAs/ })).not.toBeInTheDocument();
    expect(bench.sessions).toEqual([]);
  });

  it.each(["portInUse", "openFailed"] as const)(
    "says why the chosen port did not open: %s, and enters no bootloader",
    async (reason) => {
      bench.hello = { kind: "notOpened", reason };
      stubSerial();
      render(<FlashUnitContent />);

      await chooseThePort();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        `iot.groups.bench.unit.failed.${reason}`,
      );
      expect(bench.sessions).toEqual([]);
    },
  );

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
    expect(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.chooseOtherPort" }),
    ).toBeEnabled();
  });

  it("says the device could not be read, with Retry, instead of waiting for it", async () => {
    serveDevice(benchAmbit());
    const deviceRead = server.mount(contract.iot.getIotDevice, { status: 500 });
    server.mount(contract.iot.lookupIotDevice, { body: { device: benchAmbit() } });
    stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(await screen.findByText("iot.devices.firmware.loadError")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.firmware.flash.title")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "iot.onboarding.retry" }));

    await waitFor(() => expect(deviceRead.calls).toHaveLength(2));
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

  it("names the devices the unit may be, and still offers Register", async () => {
    const labelled = createIotDevice({
      name: "Ambit 7",
      serialNumber: "AMB-07",
      deviceType: "ambit",
    });
    server.mount(contract.iot.lookupIotDevice, {
      body: { device: null, uncomparable: [labelled] },
    });
    stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(
      await screen.findByText(`iot.devices.unitLookup.mayBeRegistered:1:${MAC}:Ambit 7 (AMB-07)`),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.devices.flashUnit.register" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(`iot.devices.flashUnit.unregistered:${MAC}`)).toBeNull();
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

  it("registers the unit as the page's family, which its Register does not let anyone change", async () => {
    const created = createIotDevice({ name: null, serialNumber: MAC, deviceType: "ambit" });
    serveDevice(created);
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    const register = server.mount(contract.iot.registerIotDevice, { body: created });
    stubSerial();
    const user = userEvent.setup();
    render(<FlashUnitContent />);

    await chooseThePort();
    await user.click(await screen.findByRole("button", { name: "iot.devices.flashUnit.register" }));

    const deviceType = await screen.findByRole("combobox", {
      name: "iot.devices.dialog.typeLabel",
    });
    expect(deviceType).toBeDisabled();
    expect(deviceType).toHaveTextContent("Ambit");
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() => expect(register.called).toBe(true));
    expect(register.body).toMatchObject({ serialNumber: MAC, deviceType: "ambit" });
  });

  it("answers the create hotkey with its own Register for the unit, and nothing before there is one", async () => {
    vi.mocked(usePathname).mockReturnValue("/en-US/platform/devices/flash");
    const created = createIotDevice({ name: null, serialNumber: MAC, deviceType: "ambit" });
    serveDevice(created);
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    const register = server.mount(contract.iot.registerIotDevice, { body: created });
    stubSerial();
    const user = userEvent.setup();
    const { router } = render(
      <SidebarProvider>
        <DevicesLayout>
          <FlashUnitContent />
        </DevicesLayout>
        <ShortcutsRoot locale="en-US" />
      </SidebarProvider>,
    );

    fireEvent.keyDown(document.body, { key: "c" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await chooseThePort();
    await screen.findByRole("button", { name: "iot.devices.flashUnit.register" });
    fireEvent.keyDown(document.body, { key: "c" });

    const dialog = await screen.findByRole("dialog");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(
      within(dialog).getByRole("textbox", { name: "iot.devices.dialog.serialLabel" }),
    ).toHaveValue(MAC);
    await user.click(within(dialog).getByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() => expect(register.called).toBe(true));
    expect(await screen.findByText(`iot.devices.flashUnit.matched:${MAC}`)).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("asks the unit again once its port drops for a moment and comes back as the same port", async () => {
    serveMatchedAmbit();
    await serveRelease();
    bench.afterReset = () => {
      bench.onBus.set(port, bench.clock + 3_000);
    };
    const requestPort = stubSerial();
    const user = userEvent.setup();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(
      await screen.findByText("iot.devices.firmware.flash.unitRuns:1.3.0"),
    ).toBeInTheDocument();
    const flash = screen.getByRole("button", FLASH_BUTTON);
    expect(hasWrittenAnything()).toBe(false);

    await user.click(flash);

    expect(await screen.findByText("iot.devices.firmware.flash.done:1.4.0")).toBeInTheDocument();
    expect(bench.sessionPorts).toEqual([port, port]);
    expect(requestPort).toHaveBeenCalledTimes(1);
  });

  it("asks the unit on the twin port granted after its reset, never another Ambit granted before", async () => {
    serveMatchedAmbit();
    await serveRelease();
    const otherAmbit = benchPort();
    bench.others.set(otherAmbit, "1.2.0");
    bench.onBus.set(otherAmbit, 0);
    bench.granted = [otherAmbit, port];
    bench.afterReset = () => {
      bench.onBus.delete(port);
      bench.onBus.set(twin, 0);
      bench.granted = [...new Set([...bench.granted, twin])];
    };
    const requestPort = stubSerial();
    const user = userEvent.setup();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(
      await screen.findByText("iot.devices.firmware.flash.unitRuns:1.3.0"),
    ).toBeInTheDocument();
    const flash = screen.getByRole("button", FLASH_BUTTON);
    expect(hasWrittenAnything()).toBe(false);

    await user.click(flash);

    expect(await screen.findByText("iot.devices.firmware.flash.done:1.4.0")).toBeInTheDocument();
    expect(bench.sessionPorts).toEqual([port, twin]);
    expect(bench.asked).not.toContain(otherAmbit);
    expect(requestPort).toHaveBeenCalledTimes(1);
  });

  it("asks the unit on the port a person chose again when it did not come back on its own", async () => {
    serveMatchedAmbit();
    bench.afterReset = () => {
      bench.onBus.delete(port);
      bench.onBus.set(twin, 0);
      // The person is quick: the deadline waits until they chose.
      bench.isClockRunning = false;
    };
    const requestPort = vi
      .fn(() => Promise.resolve(port))
      .mockImplementationOnce(() => Promise.resolve(port))
      .mockImplementationOnce(() => {
        bench.isClockRunning = true;
        return Promise.resolve(twin);
      });
    stubSerial(requestPort);
    render(<FlashUnitContent />);

    await chooseThePort();
    expect(await screen.findByText("iot.devices.firmware.flash.chooseAgain")).toBeInTheDocument();
    await chooseThePort();

    expect(
      await screen.findByText("iot.devices.firmware.flash.unitRuns:1.3.0"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", FLASH_BUTTON)).toBeEnabled();
    expect(bench.asked).toEqual([twin]);
    // The one path that opens the chooser twice: the port never came back by itself.
    expect(requestPort).toHaveBeenCalledTimes(2);
    expect(hasWrittenAnything()).toBe(false);
  });

  it("takes a unit that names no firmware by the deadline for blank, on the port it answered on", async () => {
    serveMatchedAmbit();
    bench.app.version = undefined;
    stubSerial();
    render(<FlashUnitContent />);

    await chooseThePort();

    expect(await screen.findByText("iot.devices.firmware.flash.unitBlank")).toBeInTheDocument();
    expect(screen.getByRole("button", FLASH_BUTTON)).toBeEnabled();
    expect(bench.clock).toBeGreaterThanOrEqual(30_000);
    expect(hasWrittenAnything()).toBe(false);
  });
});

const NEXT_ID = "88888888-8888-4888-8888-888888888888";
const NEXT_MAC = "94:a9:90:1c:2b:ff";

const unitDone = "iot.devices.firmware.flash.done:1.4.0";

/** Answers for two registered units, each by its own MAC and device id. */
function serveTwoUnits(first: IotDevice, second: IotDevice | null) {
  const known = second === null ? [first] : [first, second];
  server.mount(contract.iot.getIotDevice, {
    body: (call: SpyCall) =>
      createIotDeviceDetail({
        ...known.find((device) => device.id === call.params.deviceId),
        capabilities: createCapabilities(),
      }),
  });
  server.mount(contract.iot.lookupIotDevice, {
    body: (call: SpyCall) => ({
      device:
        known.find((device) =>
          serialsMatch(call.query.serialNumber, device.serialNumber, device.deviceType),
        ) ?? null,
    }),
  });
}

/** Puts the next unit on the port, running the given version. */
function plugInNext(version: string) {
  bench.unit = { ...bench.unit, mac: NEXT_MAC };
  bench.app.version = version;
}

describe("FlashUnitContent while a flash writes", () => {
  const FAMILY = { name: "iot.devices.flashUnit.family" };
  const DONE = "iot.devices.firmware.flash.done:1.4.0";

  async function renderWriting() {
    const { finish } = serveMatchedAmbit();
    await serveRelease();
    stubSerial();
    let endWrite: () => void = () => undefined;
    bench.writing = new Promise((resolve) => {
      endWrite = resolve;
    });
    const page = render(<FlashUnitContent />);

    await chooseThePort();
    await userEvent.setup().click(await screen.findByRole("button", FLASH_BUTTON));
    await waitFor(() => expect(hasWrittenAnything()).toBe(true));
    return { finish, page, endWrite };
  }

  it("holds the family until the flash has ended, and says why", async () => {
    const { endWrite } = await renderWriting();

    expect(screen.getByRole("combobox", FAMILY)).toBeDisabled();
    expect(screen.getByText("iot.devices.flashUnit.familyFlashing")).toBeInTheDocument();

    endWrite();

    expect(await screen.findByText(DONE)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("combobox", FAMILY)).toBeEnabled());
    expect(screen.queryByText("iot.devices.flashUnit.familyFlashing")).not.toBeInTheDocument();
  });

  it("leaves the unit alone when the page is opened again and its port chosen, until the flash has ended", async () => {
    const { finish, page, endWrite } = await renderWriting();
    page.unmount();
    render(<FlashUnitContent />);
    const [, flashing] = bench.sessions;
    const callsBefore = [...flashing.calls];

    await chooseThePort();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "iot.devices.firmware.flash.portFlashing",
    );
    expect(bench.sessions).toHaveLength(2);
    expect(flashing.calls).toEqual(callsBefore);

    endWrite();
    await waitFor(() => expect(BenchFlashSession.isRunningOn(port)).toBe(false));
    await chooseThePort();

    expect(finish.body).toEqual({ outcome: "succeeded" });
    expect(
      await screen.findByText("iot.devices.flashUnit.matched:Bench Ambit 7"),
    ).toBeInTheDocument();
  });
});

describe("FlashUnitContent for the next unit", () => {
  const nextAmbit = () =>
    createIotDevice({
      id: NEXT_ID,
      name: "Bench Ambit 8",
      serialNumber: "94A9901C2BFF",
      deviceType: "ambit",
    });

  async function flashFirst() {
    await serveRelease();
    stubSerial();
    render(<FlashUnitContent />);
    await chooseThePort();
    await userEvent.setup().click(await screen.findByRole("button", FLASH_BUTTON));
    expect(await screen.findByText(unitDone)).toBeInTheDocument();
  }

  it("shows another unit's own device and firmware after a flash, with nothing left of the first", async () => {
    const { start } = serveDevice(benchAmbit());
    serveTwoUnits(benchAmbit(), nextAmbit());
    await flashFirst();
    expect(screen.getByText("iot.devices.flashUnit.plugInNext")).toBeInTheDocument();

    plugInNext("1.3.0");
    await chooseThePort();

    expect(
      await screen.findByText("iot.devices.flashUnit.matched:Bench Ambit 8"),
    ).toBeInTheDocument();
    expect(screen.getByText(`iot.devices.flashUnit.identified:${NEXT_MAC}`)).toBeInTheDocument();
    expect(
      await screen.findByText("iot.devices.firmware.flash.unitRuns:1.3.0"),
    ).toBeInTheDocument();
    expect(screen.queryByText(unitDone)).not.toBeInTheDocument();
    expect(screen.queryByText(/Bench Ambit 7/)).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", FLASH_BUTTON));

    expect(await screen.findByText(unitDone)).toBeInTheDocument();
    expect(start.calls.map((call) => call.params.deviceId)).toEqual([DEVICE_ID, NEXT_ID]);
  });

  it("reads the same unit afresh when its port is chosen again", async () => {
    serveDevice(benchAmbit());
    serveTwoUnits(benchAmbit(), null);
    await flashFirst();

    await chooseThePort();

    expect(
      await screen.findByText("iot.devices.firmware.flash.unitRuns:1.4.0"),
    ).toBeInTheDocument();
    expect(screen.queryByText(unitDone)).not.toBeInTheDocument();
  });

  it("offers Register for a next unit nobody registered, and another port from there", async () => {
    serveDevice(benchAmbit());
    serveTwoUnits(benchAmbit(), null);
    await flashFirst();

    plugInNext("1.3.0");
    await chooseThePort();

    expect(
      await screen.findByText(`iot.devices.flashUnit.unregistered:${NEXT_MAC}`),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.devices.flashUnit.register" })).toBeEnabled();

    bench.unit = { ...bench.unit, mac: MAC };
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "iot.devices.firmware.flash.chooseOtherPort" }));

    expect(
      await screen.findByText("iot.devices.flashUnit.matched:Bench Ambit 7"),
    ).toBeInTheDocument();
  });
});

const AMBYTE_THING = "ambyte_bench_7";
const AMBYTE_WRITE_ID = "66666666-6666-4666-8666-666666666666";
const AMBYTE_RETRY_ID = "77777777-7777-4777-8777-777777777777";
const EXPERIMENT = { id: "55555555-5555-4555-8555-555555555555", name: "Canopy run" };
const WIFI_PASSWORD = "sunflower-field-42";
const PRIVATE_KEY = "-----BEGIN PRIVATE KEY-----MIIEvQIBADANBgkqhkiG9w0BAQEFAASC";
/** The settings partition as the backend built it: the key and the password among its entries. */
const SETTINGS_IMAGE = new TextEncoder().encode(`NVS${PRIVATE_KEY}|${WIFI_PASSWORD}`);

let signer: AppImageSigner;

beforeAll(async () => {
  signer = await AppImageSigner.create();
  trusted.push(signer.keyDigest);
});

const signedApp = async () => signer.sign(await buildAppImage({ version: "1.4.0" }));

const benchAmbyte = (overrides: Partial<IotDevice> = {}) =>
  createIotDevice({
    id: DEVICE_ID,
    name: "Bench Ambyte 3",
    serialNumber: MAC,
    deviceType: "ambyte",
    ...overrides,
  });

/** The platform's answers for an Ambyte: its bundle release, its experiment and its rows. */
function serveAmbyte(device: IotDevice, app: Uint8Array<ArrayBuffer>) {
  const served = serveDevice(device);
  const releases = server.mount(contract.iot.listIotFirmwareReleases, {
    body: {
      releases: [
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
      ],
    },
  });
  const bundle = ambyteBundle(ambyteImages(app));
  server.mount(contract.iot.downloadIotFirmwareAsset, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="asset"',
    },
    body: () => octetStream(bundle),
  });
  server.mount(contract.experiments.listExperiments, { body: [EXPERIMENT] });
  server.mount(contract.experiments.getExperimentLocations, { body: [] });
  const issue = server.mount(contract.iot.issueIotSettingsImage, {
    body: {
      thingName: AMBYTE_THING,
      endpoint: "example-ats.iot.eu-central-1.amazonaws.com",
      offset: 0x9000,
      image: btoa(String.fromCharCode(...SETTINGS_IMAGE)),
      credentialsWriteId: AMBYTE_WRITE_ID,
    },
  });
  const startWrite = server.mount(contract.iot.startDeviceCredentialsWrite, {
    body: { id: AMBYTE_RETRY_ID },
  });
  const finishWrite = server.mount(contract.iot.finishDeviceCredentialsWrite, { body: {} });

  return { ...served, releases, issue, startWrite, finishWrite };
}

async function chooseAmbyte() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "iot.devices.flashUnit.family" }));
  await user.click(await screen.findByRole("option", { name: "Ambyte" }));
}

async function fillAmbyteSettings() {
  const user = userEvent.setup();

  await user.click(
    await screen.findByRole("combobox", { name: "iot.devices.firmware.flash.ambyte.experiment" }),
  );
  await user.click(await screen.findByRole("option", { name: EXPERIMENT.name }));
  await user.type(screen.getByLabelText("iot.devices.firmware.flash.ambyte.ssid"), "JII-Field");
  await user.type(
    screen.getByLabelText("iot.devices.firmware.flash.ambyte.password"),
    WIFI_PASSWORD,
  );
  await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneFrom.noSite");
  await user.click(
    screen.getByRole("checkbox", { name: "iot.devices.firmware.flash.ambyte.timezoneConfirm" }),
  );
  await user.click(
    screen.getByRole("button", {
      name: "iot.devices.firmware.flash.ambyte.flashWithSettings:v1.4.0",
    }),
  );
}

/** Everything a person or an error report could see, as text. */
function everythingReported(consoleCalls: unknown[][]) {
  const posthogCalls = [
    ...vi.mocked(posthog.captureException).mock.calls,
    ...vi.mocked(posthog.capture).mock.calls,
    ...vi.mocked(posthog.captureLog).mock.calls,
  ];
  const seen = new WeakSet();
  const text = (value: unknown): string => {
    if (value instanceof Error) {
      return `${value.message} ${value.stack ?? ""} ${text(value.cause)}`;
    }
    if (value instanceof Uint8Array) {
      return new TextDecoder().decode(value);
    }
    if (typeof value === "object" && value !== null) {
      if (seen.has(value)) {
        return "";
      }
      seen.add(value);
      return Object.values(value).map(text).join(" ");
    }
    return String(value);
  };

  return [
    ...consoleCalls,
    ...vi.mocked(toast).mock.calls,
    ...posthogCalls,
    [Object.values(localStorage), Object.values(sessionStorage)],
    [document.body.textContent],
  ]
    .map(text)
    .join("\n");
}

describe("FlashUnitContent for an Ambyte", () => {
  beforeEach(() => {
    bench.unit = { chip: "ESP32-S3", mac: MAC };
    bench.identity = {
      mac: MAC.toUpperCase(),
      thingName: AMBYTE_THING,
      firmware: null,
      contract: 1,
      schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
      capabilities: ["identity", "rtc"],
      storage: null,
    };
  });

  it("asks an Ambyte nobody registered for its name, registers it and hands it to the Ambyte's flash panel", async () => {
    const created = benchAmbyte({ name: "Bench Ambyte" });
    const { releases } = serveAmbyte(created, await signedApp());
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    const register = server.mount(contract.iot.registerIotDevice, { body: created });
    stubSerial();
    const user = userEvent.setup();
    render(<FlashUnitContent />);

    await chooseAmbyte();
    await chooseThePort();
    await user.click(await screen.findByRole("button", { name: "iot.devices.flashUnit.register" }));
    const submit = await screen.findByRole("button", { name: "iot.devices.dialog.submit" });
    await user.click(submit);

    expect(await screen.findByText("iot.devices.dialog.nameRequired")).toBeInTheDocument();
    expect(register.called).toBe(false);

    await user.type(
      screen.getByRole("textbox", { name: "iot.devices.dialog.nameLabelRequired" }),
      "Bench Ambyte",
    );
    await user.click(submit);

    await waitFor(() => expect(register.called).toBe(true));
    expect(register.body).toMatchObject({
      serialNumber: MAC,
      deviceType: "ambyte",
      name: "Bench Ambyte",
    });
    expect(
      await screen.findByRole("combobox", { name: "iot.devices.firmware.flash.ambyte.experiment" }),
    ).toBeInTheDocument();
    expect(releases.params).toEqual({ family: "ambyte" });
    expect(screen.getByText("iot.devices.firmware.flash.ambyteDescription")).toBeInTheDocument();
    expect(hasWrittenAnything()).toBe(false);
  });

  it("asks for no settings image while another unit is on the port, and offers another port", async () => {
    const { start, issue } = serveAmbyte(benchAmbyte(), await signedApp());
    server.mount(contract.iot.lookupIotDevice, { body: { device: benchAmbyte() } });
    bench.afterReset = () => {
      bench.unit = { chip: "ESP32-S3", mac: "94:a9:90:1c:2b:ff" };
    };
    stubSerial();
    render(<FlashUnitContent />);

    await chooseAmbyte();
    await chooseThePort();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      `errors.reason.UNIT_MISMATCH:${MAC}:94:a9:90:1c:2b:ff`,
    );
    expect(
      screen.getByRole("button", { name: "iot.devices.firmware.flash.chooseOtherPort" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("combobox", { name: "iot.devices.firmware.flash.ambyte.experiment" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /flash\.ambyte\./ })).not.toBeInTheDocument();
    expect(issue.called).toBe(false);
    expect(start.called).toBe(false);
    expect(hasWrittenAnything()).toBe(false);
  });

  it("refuses a release nobody signed before credentials are issued, so the device keeps its certificate", async () => {
    const { start, finish, issue } = serveAmbyte(
      benchAmbyte({ status: "active" }),
      await buildAppImage({ version: "1.4.0" }),
    );
    server.mount(contract.iot.lookupIotDevice, {
      body: { device: benchAmbyte({ status: "active" }) },
    });
    stubSerial();
    render(<FlashUnitContent />);

    await chooseAmbyte();
    await chooseThePort();
    await fillAmbyteSettings();
    await userEvent.setup().click(
      await screen.findByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.rotateAction",
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "errors.reason.RELEASE_NOT_SIGNED:1.4.0",
    );
    await waitFor(() => expect(finish.called).toBe(true));
    expect(start.body).toEqual({ tag: "v1.4.0", version: "1.4.0" });
    expect(finish.body).toMatchObject({
      outcome: "failed",
      failure: { step: "check_release", code: "RELEASE_NOT_SIGNED" },
    });
    expect(issue.called).toBe(false);
    expect(hasWrittenAnything()).toBe(false);
  });

  it.each([
    { known: "no version", versions: [] },
    {
      known: "a version",
      versions: [
        {
          version: "1.3.0",
          firstSeen: "2026-12-01T00:00:00.000Z",
          lastSeen: "2026-12-20T00:00:00.000Z",
          count: 5,
        },
      ],
    },
  ])(
    "issues and writes nothing for a silent Ambyte the platform knows $known for",
    async ({ versions }) => {
      const { finish, issue } = serveAmbyte(benchAmbyte(), await signedApp());
      server.mount(contract.iot.getDeviceFirmwareHistory, { body: { versions } });
      server.mount(contract.iot.lookupIotDevice, { body: { device: benchAmbyte() } });
      stubSerial();
      bench.app.version = undefined;
      bench.identity = undefined;
      render(<FlashUnitContent />);

      await chooseAmbyte();
      await chooseThePort();
      expect(
        await screen.findByText("iot.devices.firmware.flash.ambyte.unitUnanswered"),
      ).toBeInTheDocument();
      await fillAmbyteSettings();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "errors.reason.UNIT_STORAGE_UNKNOWN:1.4.0",
      );
      await waitFor(() => expect(finish.called).toBe(true));
      expect(finish.body).toMatchObject({
        failure: { step: "check_storage", code: "UNIT_STORAGE_UNKNOWN" },
      });
      expect(issue.called).toBe(false);
      expect(hasWrittenAnything()).toBe(false);
    },
  );

  const V130 = { tag: "v1.3.0", version: "1.3.0" };
  const V140 = { tag: "v1.4.0", version: "1.4.0" };

  const cutOff = (written: FlashWritten) =>
    createFlashAction({
      written,
      outcome: "failed",
      failure: { step: "write", code: "FLASH_WRITE_FAILED", values: {} },
    });

  const refusedAtCheck = (written: FlashWritten) =>
    createFlashAction({
      written,
      outcome: "failed",
      failure: {
        step: "check_storage",
        code: "UNIT_STORAGE_UNKNOWN",
        values: { version: written.version },
      },
    });

  /** An Ambyte that does not answer on its port, with these flashes on its record. */
  async function chooseSilentAmbyte(flashes: FlashAction[]) {
    const served = serveAmbyte(benchAmbyte(), await signedApp());
    server.mount(contract.iot.lookupIotDevice, { body: { device: benchAmbyte() } });
    server.mount(contract.iot.listDeviceActions, {
      body: { items: flashes, page: 1, pageSize: 20, totalPages: 1, totalCount: flashes.length },
    });
    stubSerial();
    const identity = bench.identity;
    bench.identity = undefined;
    bench.app.version = undefined;
    render(<FlashUnitContent />);

    await chooseAmbyte();
    await chooseThePort();

    return { ...served, startAnswering: () => (bench.identity = identity) };
  }

  it.each([
    { after: "straight away", flashes: [cutOff(V140)] },
    { after: "after a refusal that wrote nothing", flashes: [refusedAtCheck(V130), cutOff(V140)] },
  ])(
    "writes a release again $after when its write onto the now silent Ambyte was cut off",
    async ({ flashes }) => {
      const { issue, finish, startAnswering } = await chooseSilentAmbyte(flashes);

      expect(
        await screen.findByText("iot.devices.firmware.flash.ambyte.unitUnfinished:v1.4.0"),
      ).toBeInTheDocument();
      startAnswering();
      await fillAmbyteSettings();

      expect(
        await screen.findByText("iot.devices.firmware.flash.ambyte.done:1.4.0"),
      ).toBeInTheDocument();
      expect(issue.calls).toHaveLength(1);
      expect(finish.body).toEqual({ outcome: "succeeded" });
      expect(bench.sessions.at(-1)?.calls).toContain("write 0,8000,9000,f000,20000");
    },
  );

  it("refuses another release than the one cut off, and names the one that can be flashed again", async () => {
    const { issue, finish } = await chooseSilentAmbyte([cutOff(V130)]);

    await fillAmbyteSettings();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "errors.reason.UNIT_WRITE_UNFINISHED:1.4.0:v1.3.0",
    );
    await waitFor(() => expect(finish.called).toBe(true));
    expect(finish.body).toMatchObject({
      failure: { step: "check_storage", code: "UNIT_WRITE_UNFINISHED" },
    });
    expect(issue.called).toBe(false);
    expect(hasWrittenAnything()).toBe(false);
  });

  it("refuses the same release when its last flash stopped at a check, before anything was written", async () => {
    const { issue } = await chooseSilentAmbyte([refusedAtCheck(V140)]);

    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.unitUnanswered"),
    ).toBeInTheDocument();
    await fillAmbyteSettings();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "errors.reason.UNIT_STORAGE_UNKNOWN:1.4.0",
    );
    expect(issue.called).toBe(false);
    expect(hasWrittenAnything()).toBe(false);
  });

  it("writes nothing when the unit on the port is not the device whose write was cut off", async () => {
    const { issue } = await chooseSilentAmbyte([cutOff(V140)]);

    await screen.findByText("iot.devices.firmware.flash.ambyte.unitUnfinished:v1.4.0");
    bench.unit = { chip: "ESP32-S3", mac: "94:a9:90:1c:2b:ff" };
    await fillAmbyteSettings();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      `errors.reason.UNIT_MISMATCH:${MAC}:94:a9:90:1c:2b:ff`,
    );
    expect(issue.called).toBe(false);
    expect(hasWrittenAnything()).toBe(false);
  });

  it("writes the release and the settings image, retries the held bytes, and lets no secret reach a log, toast or report", async () => {
    const consoleCalls: unknown[][] = [];
    const levels: ("log" | "info" | "warn" | "error" | "debug")[] = [
      "log",
      "info",
      "warn",
      "error",
      "debug",
    ];
    for (const level of levels) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        consoleCalls.push(args);
      });
    }
    const { start, finish, issue, startWrite, finishWrite } = serveAmbyte(
      benchAmbyte(),
      await signedApp(),
    );
    server.mount(contract.iot.lookupIotDevice, { body: { device: benchAmbyte() } });
    const requestPort = stubSerial();
    const user = userEvent.setup();
    // The first restart answers with another unit's thing name.
    const rightIdentity = bench.identity;
    bench.identity = rightIdentity && { ...rightIdentity, thingName: "ambyte_other" };
    render(<FlashUnitContent />);

    await chooseAmbyte();
    await chooseThePort();
    await fillAmbyteSettings();

    expect(
      await screen.findByText(/errors\.reason\.THING_NAME_MISMATCH:ambyte_bench_7:ambyte_other/),
    ).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.flash.ambyte.heldNote")).toBeInTheDocument();
    expect(finishWrite.body).toEqual({
      outcome: "failed",
      failure: {
        step: "check_identity",
        code: "THING_NAME_MISMATCH",
        values: { expected: AMBYTE_THING, reported: "ambyte_other" },
      },
    });

    bench.identity = rightIdentity;
    await chooseThePort();
    await user.click(
      await screen.findByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.retryRelease:v1.4.0",
      }),
    );

    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.done:1.4.0"),
    ).toBeInTheDocument();
    expect(issue.calls).toHaveLength(1);
    expect(startWrite.calls).toHaveLength(1);
    expect(finishWrite.calls.map((call) => call.params.writeId)).toEqual([
      AMBYTE_WRITE_ID,
      AMBYTE_RETRY_ID,
    ]);
    expect(finishWrite.body).toEqual({ outcome: "succeeded" });
    expect(start.calls).toHaveLength(2);
    expect(finish.body).toEqual({ outcome: "succeeded" });
    expect(bench.sessions.at(-1)?.calls).toContain("write 0,8000,9000,f000,20000");
    expect(Array.from(bench.sessions.at(-1)?.memory.get(0x9000) ?? [])).toEqual(
      Array.from(SETTINGS_IMAGE),
    );
    expect(bench.clockSetTo).toHaveLength(1);
    expect(
      screen.getByText("iot.devices.firmware.flash.ambyte.report.clockSet:2026-12-22 20:00:00"),
    ).toBeInTheDocument();
    expect(requestPort).toHaveBeenCalledTimes(2);

    const reported = everythingReported(consoleCalls);
    expect(reported).not.toContain(WIFI_PASSWORD);
    expect(reported).not.toContain(PRIVATE_KEY);
    expect(reported).not.toContain(btoa(String.fromCharCode(...SETTINGS_IMAGE)));
  });

  describe("whose unit is asked once more before its certificate is replaced", () => {
    /** Fills the settings of an active Ambyte, and stops at the question whether to rotate. */
    async function fillUpToRotation() {
      const active = benchAmbyte({ status: "active" });
      const { issue } = serveAmbyte(active, await signedApp());
      server.mount(contract.iot.lookupIotDevice, { body: { device: active } });
      stubSerial();
      render(<FlashUnitContent />);
      await chooseAmbyte();
      await chooseThePort();
      await fillAmbyteSettings();
      const rotate = await screen.findByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.rotateAction",
      });
      return { issue, rotate };
    }

    it("issues nothing when another unit was put on the port meanwhile", async () => {
      const { issue, rotate } = await fillUpToRotation();
      bench.unit = { ...bench.unit, mac: NEXT_MAC };

      await userEvent.setup().click(rotate);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        `errors.reason.UNIT_MISMATCH:${MAC}:${NEXT_MAC}`,
      );
      expect(issue.called).toBe(false);
      expect(hasWrittenAnything()).toBe(false);
    });

    it("issues nothing for another blank unit on the port, which only its bootloader tells apart", async () => {
      bench.app.version = undefined;
      const { issue, rotate } = await fillUpToRotation();
      bench.unit = { ...bench.unit, mac: NEXT_MAC };

      await userEvent.setup().click(rotate);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        `errors.reason.UNIT_MISMATCH:${MAC}:${NEXT_MAC}`,
      );
      expect(issue.called).toBe(false);
      expect(hasWrittenAnything()).toBe(false);
    });

    it("issues nothing when the unit is gone from the port, and keeps what was filled in", async () => {
      const { issue, rotate } = await fillUpToRotation();
      bench.onBus.delete(port);

      await userEvent.setup().click(rotate);

      expect(await screen.findByRole("alert")).toHaveTextContent("errors.reason.UNIT_SILENT");
      expect(screen.getByLabelText("iot.devices.firmware.flash.ambyte.ssid")).toHaveValue(
        "JII-Field",
      );
      expect(issue.called).toBe(false);
      expect(hasWrittenAnything()).toBe(false);
    });
  });

  it("goes on with the flash when the device cannot be read again after its image is issued", async () => {
    serveAmbyte(benchAmbyte(), await signedApp());
    server.mount(contract.iot.lookupIotDevice, { body: { device: benchAmbyte() } });
    stubSerial();
    render(<FlashUnitContent />);
    await chooseAmbyte();
    await chooseThePort();
    await screen.findByLabelText("iot.devices.firmware.flash.ambyte.ssid");
    const laterReads = server.mount(contract.iot.getIotDevice, { status: 500 });

    await fillAmbyteSettings();

    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.done:1.4.0"),
    ).toBeInTheDocument();
    expect(laterReads.called).toBe(true);
    expect(screen.queryByText("iot.devices.firmware.loadError")).not.toBeInTheDocument();
  });

  describe("with a settings image held", () => {
    const RETRY = { name: "iot.devices.firmware.flash.ambyte.retryRelease:v1.4.0" };
    const GO_ON = { name: "iot.devices.flashUnit.loseImageAction" };

    const nextAmbyte = () =>
      benchAmbyte({ id: NEXT_ID, name: "Bench Ambyte 4", serialNumber: NEXT_MAC });

    /** The first unit's write fails, and the next unit is put on its port. */
    async function holdImageAndChooseNext() {
      const { issue } = serveAmbyte(benchAmbyte(), await signedApp());
      serveTwoUnits(benchAmbyte(), nextAmbyte());
      const rightIdentity = bench.identity;
      bench.identity = rightIdentity && { ...rightIdentity, thingName: "ambyte_other" };
      stubSerial();
      render(<FlashUnitContent />);
      await chooseAmbyte();
      await chooseThePort();
      await fillAmbyteSettings();
      await screen.findByText(/errors\.reason\.THING_NAME_MISMATCH/);

      bench.identity = rightIdentity;
      plugInNext("1.3.0");
      await chooseThePort();
      expect(
        await screen.findByText(`iot.devices.flashUnit.loseImage:${MAC}:${NEXT_MAC}`),
      ).toBeInTheDocument();

      return { issue };
    }

    it("says the image would be lost before it goes on, then keeps nothing of the first unit", async () => {
      const { issue } = await holdImageAndChooseNext();

      await userEvent.setup().click(screen.getByRole("button", GO_ON));

      expect(
        await screen.findByText("iot.devices.flashUnit.matched:Bench Ambyte 4"),
      ).toBeInTheDocument();
      expect(await screen.findByLabelText("iot.devices.firmware.flash.ambyte.ssid")).toHaveValue(
        "",
      );
      expect(screen.queryByRole("button", RETRY)).not.toBeInTheDocument();
      expect(
        screen.queryByText("iot.devices.firmware.flash.ambyte.heldNote"),
      ).not.toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "iot.devices.flashUnit.family" })).toBeEnabled();
      expect(issue.calls).toHaveLength(1);
    });

    it("keeps the image when the operator stays, and writes it once its own unit is back", async () => {
      const { issue } = await holdImageAndChooseNext();
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "common.cancel" }));

      expect(screen.getByRole("button", RETRY)).toBeDisabled();
      expect(screen.getByRole("combobox", { name: "iot.devices.flashUnit.family" })).toBeDisabled();
      expect(screen.getByText("iot.devices.flashUnit.familyHeld")).toBeInTheDocument();

      bench.unit = { ...bench.unit, mac: MAC };
      await chooseThePort();
      await waitFor(() => expect(screen.getByRole("button", RETRY)).toBeEnabled());
      await user.click(screen.getByRole("button", RETRY));

      expect(
        await screen.findByText("iot.devices.firmware.flash.ambyte.done:1.4.0"),
      ).toBeInTheDocument();
      expect(issue.calls).toHaveLength(1);
      expect(screen.getByRole("combobox", { name: "iot.devices.flashUnit.family" })).toBeEnabled();
    });

    it("drops an image whose certificate was replaced since, and asks for the settings again", async () => {
      const { issue } = await holdImageAndChooseNext();
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "common.cancel" }));
      server.mount(contract.iot.startDeviceCredentialsWrite, {
        status: 400,
        body: {
          defined: false,
          code: "BAD_REQUEST",
          status: 400,
          message: "The device's certificate was replaced",
          data: { code: "CREDENTIALS_REPLACED", details: {} },
        },
      });
      bench.unit = { ...bench.unit, mac: MAC };
      await chooseThePort();
      await waitFor(() => expect(screen.getByRole("button", RETRY)).toBeEnabled());

      await user.click(screen.getByRole("button", RETRY));

      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent("errors.reason.CREDENTIALS_REPLACED"),
      );
      expect(
        await screen.findByLabelText("iot.devices.firmware.flash.ambyte.ssid"),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", RETRY)).not.toBeInTheDocument();
      expect(bench.sessions.at(-1)?.calls).toEqual([]);
      expect(issue.calls).toHaveLength(1);
    });

    it("keeps the image when the next port's unit does not answer", async () => {
      await holdImageAndChooseNext();
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "common.cancel" }));

      bench.isSilent = true;
      await chooseThePort();

      expect(await screen.findByText("errors.reason.BOOTLOADER_NO_ANSWER")).toBeInTheDocument();
      expect(screen.getByRole("button", RETRY)).toBeDisabled();
      expect(screen.getByText("iot.devices.firmware.flash.ambyte.heldNote")).toBeInTheDocument();
    });
  });
});
