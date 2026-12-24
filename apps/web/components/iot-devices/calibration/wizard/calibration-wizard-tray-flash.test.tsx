import { manifestImages, manifestJson } from "@/test/bench-release";
import { stubBlobReading } from "@/test/blob-reading";
import {
  createCalibrationDefinition,
  createCalibrationDefinitionVersion,
  createFirmwareRelease,
  createFlashAction,
  createIotDevice,
  createIotDeviceDetail,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { SimulatedSerial } from "@/test/simulated-serial";
import { render, screen, waitFor } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { MINIPAR_SERIAL_PROTOCOL } from "@repo/iot";
import type { BootloaderUnit, FlashPlan, FlashProgress } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { CalibrationWizard } from "./calibration-wizard";

const MAC = "a4:cf:12:6b:3e:01";
const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";
const FLASH_ID = "33333333-3333-4333-8333-333333333333";

const bench = vi.hoisted(() => {
  const state: {
    version: string;
    partitionTable: Uint8Array;
    /** Whether the unit's app names its MAC. */
    namesItself: boolean;
    /** The MAC of the chip on the port when a flash begins, for a unit swapped since it was read. */
    chipMac?: string;
    writes: number;
    /** The one port the unit answers on, when it matters which. */
    port?: SerialPort;
    onReset?: () => void;
  } = { version: "1.3.0", partitionTable: new Uint8Array(), namesItself: true, writes: 0 };
  return state;
});

/** The unit's ROM bootloader; a write leaves it running the release. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", async () => {
  const { FakeAmbitBootloader } = await import("@/test/fake-ambit-bootloader");

  return {
    EsptoolBootloader: class extends FakeAmbitBootloader {
      unit: BootloaderUnit = { chip: "ESP32-C3", mac: bench.chipMac ?? MAC };

      constructor(port: SerialPort) {
        super(bench.partitionTable);
        this.isSilent = bench.port !== undefined && port !== bench.port;
      }

      async write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void) {
        await super.write(plan, onProgress);
        bench.writes += 1;
        bench.version = "1.4.0";
      }

      leave() {
        if (!this.isSilent) bench.onReset?.();
        return super.leave();
      }
    },
  };
});

const IMAGES = manifestImages("minipar-fw-v1.4.0.bin");
const V140 = createFirmwareRelease({
  version: "v1.4.0",
  assets: ["manifest.json", ...Object.keys(IMAGES)].map((name) => ({
    name,
    sizeBytes: 4,
    downloadUrl: `https://example.org/${name}`,
  })),
});

/** Registered under its label before MiniPARs printed their MAC. */
const LABELLED = createIotDevice({
  deviceType: "minipar",
  serialNumber: "MP-07",
  name: "MiniPAR 7",
});

function miniParAnswer(line: string): string {
  if (line === "hello") return `MiniPAR,1.1,${bench.version}\r\n`;
  if (bench.namesItself && line === JSON.stringify(MINIPAR_SERIAL_PROTOCOL)) {
    return `{"device_name":"MiniPAR","device_version":"1.1","device_id":"${MAC.toUpperCase()}","device_battery":"NaN","sample":[{"protocol_id":"NaN","set":[{"device":"MiniPAR","version":"1.1"}]}]}7A1E3AA1\r\n`;
  }
  return "error:unknown_command\r\n";
}

function octetStream(data: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
}

const ASSET_HEADERS = {
  "content-type": "application/octet-stream",
  "content-disposition": 'attachment; filename="asset"',
};

async function serveRelease() {
  const manifest = new TextEncoder().encode(JSON.stringify(await manifestJson(IMAGES, "1.4.0")));

  server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [V140] } });
  server.mount(contract.iot.downloadIotFirmwareAsset, {
    headers: ASSET_HEADERS,
    body: ({ params }: SpyCall) => {
      const image = new Map(Object.entries(IMAGES)).get(String(params.asset))?.data;
      return octetStream(image ?? manifest);
    },
  });
}

/** A bus on which a unit comes back as another port each time it is reset. */
class MovingSerial extends EventTarget {
  private unit = MovingSerial.plug();

  private static plug() {
    const unit = new SimulatedSerial(miniParAnswer);
    unit.isSilent = bench.version !== "1.4.0";
    bench.port = unit.port;
    return unit;
  }

  move() {
    const left = this.unit.port;
    left.open = () => Promise.reject(new Error("The device has been lost."));
    this.unit = MovingSerial.plug();
  }

  requestPort() {
    return Promise.resolve(this.unit.port);
  }

  getPorts() {
    return Promise.resolve([this.unit.port]);
  }
}

function serveDefinition() {
  const definition = createCalibrationDefinition({ id: DEFINITION_ID, family: "minipar" });
  server.mount(contract.iot.getCalibrationDefinition, { body: definition });
  server.mount(contract.iot.getCalibrationVersionForFirmware, {
    body: createCalibrationDefinitionVersion({
      definitionId: DEFINITION_ID,
      captureProcedure: definition.captureProcedure,
    }),
  });
}

function serveRecord(deviceId: string) {
  const row = createFlashAction({ id: FLASH_ID, deviceId, outcome: "started" });
  return {
    start: server.mount(contract.iot.startDeviceFlash, { body: row }),
    finish: server.mount(contract.iot.finishDeviceFlash, { body: row }),
  };
}

async function openTray() {
  render(
    <CalibrationWizard family="minipar" presetDefinitionId={DEFINITION_ID} onClose={vi.fn()} />,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "iot.calibration.connect.action" }),
  );
}

async function pressFlash() {
  const flash = await screen.findByRole("button", {
    name: "iot.calibration.sitting.flash.start:v1.4.0",
  });
  await waitFor(() => expect(flash).toBeEnabled());
  await userEvent.click(flash);
}

let restoreBlobReading: () => void;

beforeAll(() => {
  restoreBlobReading = stubBlobReading();
});

afterAll(() => {
  restoreBlobReading();
});

describe("a tray that flashes with the bench's own flasher", { timeout: 40_000 }, () => {
  beforeEach(async () => {
    bench.version = "1.3.0";
    bench.port = undefined;
    bench.onReset = undefined;
    bench.namesItself = true;
    bench.chipMac = undefined;
    bench.writes = 0;
    bench.partitionTable = IMAGES["partitions.bin"].data;
    Object.defineProperty(navigator, "serial", {
      value: new SimulatedSerial(miniParAnswer),
      configurable: true,
    });

    serveDefinition();
    server.mount(contract.iot.listMyBenchInstrumentDeclarations, { body: [] });
    server.mount(contract.iot.listCalibrationDefinitions, { body: [] });
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    server.mount(contract.iot.listIotDevices, { body: [LABELLED] });
    server.mount(contract.iot.listIotDeviceGroups, { body: [] });
    server.mount(contract.organizations.listMyOrganizations, { body: [] });
    server.mount(contract.iot.getIotDevice, { body: createIotDeviceDetail(LABELLED) });
    server.mount(contract.iot.lookupIotDevice, {
      body: { device: null, uncomparable: [LABELLED] },
    });
    await serveRelease();
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "serial");
  });

  it("flashes a unit named by hand as a device registered under a typed serial, and keeps it that device", async () => {
    const { start, finish } = serveRecord(LABELLED.id);
    const register = server.mount(contract.iot.registerIotDevice, { status: 500 });
    await openTray();

    await userEvent.click(
      await screen.findByRole("radio", { name: /MiniPAR 7/ }, { timeout: 10_000 }),
    );

    expect(
      await screen.findByText("iot.calibration.sitting.flash.unchecked:MiniPAR 7:MP-07"),
    ).toBeInTheDocument();
    await pressFlash();

    await waitFor(() => expect(finish.body).toEqual({ outcome: "succeeded" }), {
      timeout: 20_000,
    });
    expect(start.params).toMatchObject({ deviceId: LABELLED.id });
    await waitFor(
      () => expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled(),
      { timeout: 10_000 },
    );
    expect(screen.queryByText("iot.calibration.sitting.whichDevice")).toBeNull();
    expect(register.called).toBe(false);
  });

  it("writes nothing to a unit swapped since it named its MAC on the port", async () => {
    bench.chipMac = "a4:cf:12:6b:3e:ff";
    const { finish } = serveRecord(LABELLED.id);
    await openTray();

    await userEvent.click(
      await screen.findByRole("radio", { name: /MiniPAR 7/ }, { timeout: 10_000 }),
    );
    await pressFlash();

    await waitFor(
      () =>
        expect(finish.body).toEqual({
          outcome: "failed",
          failure: {
            step: "check_unit",
            code: "UNIT_SWAPPED",
            values: { expectedSerial: MAC.toUpperCase(), reportedSerial: "a4:cf:12:6b:3e:ff" },
          },
        }),
      { timeout: 10_000 },
    );
    expect(bench.writes).toBe(0);
  });

  it("writes nothing to a unit named by hand whose chip is another device's, and says under which address", async () => {
    bench.namesItself = false;
    const registered = MAC.toUpperCase().replaceAll(":", "-");
    const other = createIotDevice({
      deviceType: "minipar",
      serialNumber: registered,
      name: "MiniPAR 12",
    });
    const lookup = server.mount(contract.iot.lookupIotDevice, { body: { device: other } });
    const { finish } = serveRecord(LABELLED.id);
    await openTray();

    await userEvent.click(
      await screen.findByRole("radio", { name: /MiniPAR 7/ }, { timeout: 10_000 }),
    );
    expect(lookup.called).toBe(false);
    await pressFlash();

    expect(
      await screen.findByText(
        new RegExp(`errors\\.reason\\.UNIT_IS_OTHER_DEVICE:${registered}`),
        {},
        { timeout: 10_000 },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/MiniPAR 12/)).not.toBeInTheDocument();
    expect(finish.body).toEqual({
      outcome: "failed",
      failure: {
        step: "check_unit",
        code: "UNIT_IS_OTHER_DEVICE",
        values: { reportedSerial: registered },
      },
    });
    expect(bench.writes).toBe(0);
  });

  it("flashes a unit that answers nothing on the port the read of its chip left it on", async () => {
    const serial = new MovingSerial();
    bench.onReset = () => serial.move();
    Object.defineProperty(navigator, "serial", { value: serial, configurable: true });
    const blank = createIotDevice({ deviceType: "minipar", serialNumber: MAC });
    server.mount(contract.iot.getIotDevice, { body: createIotDeviceDetail(blank) });
    server.mount(contract.iot.lookupIotDevice, { body: { device: blank } });
    const { finish } = serveRecord(blank.id);

    await openTray();
    await userEvent.click(
      await screen.findByRole(
        "button",
        { name: "iot.calibration.sitting.boot.read" },
        { timeout: 20_000 },
      ),
    );
    await screen.findByText(
      `iot.calibration.sitting.boot.identified:${MAC}`,
      {},
      { timeout: 10_000 },
    );
    await pressFlash();

    await waitFor(() => expect(finish.body).toEqual({ outcome: "succeeded" }), {
      timeout: 20_000,
    });
  });
});
