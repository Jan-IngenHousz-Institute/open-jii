import { SERIAL_ACCESS } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { UnitReply } from "@/hooks/iot/useBenchFlash/web-serial-access";
import { ambyteBundle, ambyteImages, manifestImages, manifestJson } from "@/test/bench-release";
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
import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type * as IotModule from "@repo/iot";
import { MINIPAR_SERIAL_PROTOCOL } from "@repo/iot";
import type { BootloaderUnit, FlashPlan, FlashProgress } from "@repo/iot";
import { AppImageSigner, buildAppImage } from "@repo/iot/flash/testing/signed-app-image";

import { CalibrationWizard } from "./calibration-wizard";

const MAC = "a4:cf:12:6b:3e:01";
const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";
const FLASH_ID = "33333333-3333-4333-8333-333333333333";

const trusted = vi.hoisted((): string[] => []);

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<typeof IotModule>()),
  AMBYTE_RELEASE_KEY_DIGESTS: trusted,
}));

const bench = vi.hoisted(() => ({
  chip: "ESP32-C3",
  version: "1.3.0",
  partitionTable: new Uint8Array(),
  clock: 0,
}));

/** The unit's ROM bootloader; a write leaves it running the release. */
vi.mock("@repo/iot/flash/web/esptool-bootloader", async () => {
  const { FakeAmbitBootloader } = await import("@/test/fake-ambit-bootloader");

  return {
    EsptoolBootloader: class extends FakeAmbitBootloader {
      unit: BootloaderUnit = { chip: bench.chip, mac: MAC };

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
  if (line === JSON.stringify(MINIPAR_SERIAL_PROTOCOL)) {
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

const AMBYTE_BUNDLE = "ambyte-iot-v1.4.0.zip";
const NEW_AMBYTE = createIotDevice({ deviceType: "ambyte", serialNumber: MAC, name: "Ambyte 1" });

/** A tray of Ambytes, with a release signed by a trusted key and one device under the chip's MAC. */
async function serveAmbytes() {
  const signer = await AppImageSigner.create();
  trusted.push(signer.keyDigest);
  const app = await signer.sign(await buildAppImage({ version: "1.4.0" }));
  const bundle = ambyteBundle(ambyteImages(app));

  serveDefinition("ambyte");
  server.mount(contract.iot.getIotDevice, { body: createIotDeviceDetail(NEW_AMBYTE) });
  server.mount(contract.iot.lookupIotDevice, { body: { device: NEW_AMBYTE } });
  server.mount(contract.iot.listIotFirmwareReleases, {
    body: {
      releases: [
        createFirmwareRelease({
          version: "v1.4.0",
          assets: [
            {
              name: AMBYTE_BUNDLE,
              sizeBytes: bundle.length,
              downloadUrl: `https://example.org/${AMBYTE_BUNDLE}`,
            },
          ],
        }),
      ],
    },
  });
  server.mount(contract.iot.downloadIotFirmwareAsset, {
    headers: ASSET_HEADERS,
    body: () => octetStream(bundle),
  });
}

/** What the Ambyte prints to whoever opens its port, on a clock that moves only when waited on. */
function ambyteSays(reply: () => UnitReply) {
  const access = SERIAL_ACCESS.ambyte;
  vi.spyOn(access, "read").mockImplementation(() => Promise.resolve(reply()));
  vi.spyOn(access, "now").mockImplementation(() => bench.clock);
  vi.spyOn(access, "pause").mockImplementation((ms) => {
    bench.clock += ms;
    return Promise.resolve();
  });
}

function serveDefinition(family: CalibrationFamily) {
  const definition = createCalibrationDefinition({ id: DEFINITION_ID, family });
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

async function openTray(family: CalibrationFamily) {
  render(
    <CalibrationWizard family={family} presetDefinitionId={DEFINITION_ID} onClose={vi.fn()} />,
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
    bench.chip = "ESP32-C3";
    bench.clock = 0;
    bench.version = "1.3.0";
    bench.partitionTable = IMAGES["partitions.bin"].data;
    Object.defineProperty(navigator, "serial", {
      value: new SimulatedSerial(miniParAnswer),
      configurable: true,
    });

    serveDefinition("minipar");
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
    await openTray("minipar");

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

  describe("over an Ambyte that answers nothing", () => {
    beforeEach(async () => {
      bench.chip = "ESP32-S3";
      const serial = new SimulatedSerial(() => "");
      serial.isSilent = true;
      Object.defineProperty(navigator, "serial", { value: serial, configurable: true });
      await serveAmbytes();
    });

    async function readInBootloader() {
      await openTray("ambyte");
      await userEvent.click(
        await screen.findByRole(
          "button",
          { name: "iot.calibration.sitting.boot.read" },
          { timeout: 20_000 },
        ),
      );
      await screen.findByText(`iot.calibration.sitting.boot.identified:${MAC}`);
    }

    it("flashes a new board, whose boot ROM and partition table say its flash is erased", async () => {
      bench.partitionTable = new Uint8Array();
      ambyteSays(() =>
        bench.version === "1.4.0"
          ? { version: "1.4.0", printed: "" }
          : { printed: "invalid header: 0xffffffff", storage: { kind: "blank" } },
      );
      const { start, finish } = serveRecord(NEW_AMBYTE.id);

      await readInBootloader();
      await pressFlash();

      await waitFor(() => expect(finish.body).toEqual({ outcome: "succeeded" }));
      expect(start.params).toMatchObject({ deviceId: NEW_AMBYTE.id });
    });

    it("refuses one that only stays silent", async () => {
      ambyteSays(() => ({ printed: "", storage: { kind: "unknown" }, isSilent: true }));
      const { finish } = serveRecord(NEW_AMBYTE.id);

      await readInBootloader();
      await pressFlash();

      expect(await screen.findAllByText(/errors\.reason\.UNIT_STORAGE_UNKNOWN/)).not.toEqual([]);
      expect(finish.body).toMatchObject({ failure: { code: "UNIT_STORAGE_UNKNOWN" } });
      expect(bench.version).toBe("1.3.0");
    });
  });
});
