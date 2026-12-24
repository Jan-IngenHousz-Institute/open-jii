import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { ambyteBundle, ambyteImages } from "@/test/bench-release";
import { stubBlobReading } from "@/test/blob-reading";
import {
  createCapabilities,
  createDeviceGroupDetail,
  createDeviceGroupMember,
  createFirmwareRelease,
  createFlashAction,
  createIotDeviceDetail,
} from "@/test/factories";
import type { FakeAmbitBootloader } from "@/test/fake-ambit-bootloader";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { createTestQueryClient, render, screen, waitFor, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { useParams } from "next/navigation";
import posthog from "posthog-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import type * as IotModule from "@repo/iot";
import { GenericDeviceDriver } from "@repo/iot";
import type { AmbyteWifiReading, FlashPlan, FlashProgress } from "@repo/iot";
import { AppImageSigner, buildAppImage } from "@repo/iot/flash/testing/signed-app-image";
import type { SerialPort } from "@repo/iot/transport/web";
import { toast } from "@repo/ui/hooks/use-toast";

import { GroupBenchContent } from "./group-bench-content";

const trusted = vi.hoisted((): string[] => []);

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<typeof IotModule>()),
  AMBYTE_RELEASE_KEY_DIGESTS: trusted,
}));

/** Each unit on the bench by its port: what its bootloader and its app answer. */
const bench = vi.hoisted(() => ({
  units: new Array<BenchUnit>(),
  isPicking: false,
  pickError: null,
  isConnected: (unitId: string) =>
    bench.units.some((unit) => unit.id === unitId && unit.state.kind === "connected"),
  readSerial: (unitId: string) => {
    const state = bench.units.find((unit) => unit.id === unitId)?.state;
    return Promise.resolve(state?.kind === "connected" ? state.serial : undefined);
  },
  connect: vi.fn(),
  close: vi.fn(() => Promise.resolve()),
  reopen: vi.fn(() => Promise.resolve()),
  remove: vi.fn(() => Promise.resolve()),
  reconnectKnown: vi.fn(),
  onPort: new Map<unknown, { mac: string; thingName: string; version: string }>(),
  sessions: new Array<FakeAmbitBootloader>(),
}));

vi.mock("@/hooks/iot/useIotGroupConnections/useIotGroupConnections", () => ({
  useIotGroupConnections: () => bench,
}));

vi.mock("@repo/iot/flash/web/esptool-bootloader", async () => {
  const { FakeAmbitBootloader } = await import("@/test/fake-ambit-bootloader");

  return {
    EsptoolBootloader: class extends FakeAmbitBootloader {
      private readonly port: unknown;

      constructor(port: unknown) {
        super(new Uint8Array([0xaa, 0x50, 0x01, 0x02]));
        this.port = port;
        this.unit = { chip: "ESP32-S3", mac: bench.onPort.get(port)?.mac ?? "" };
        bench.sessions.push(this);
      }

      async write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void) {
        await super.write(plan, onProgress);
        const app = bench.onPort.get(this.port);
        if (app !== undefined) app.version = "1.4.0";
      }
    },
  };
});

/** The unit's app on each port, which names its thing and firmware in `identity`. */
vi.mock("@/hooks/iot/useBenchFlash/web-serial-access", () => ({
  WebSerialAccess: class {
    read(port: unknown) {
      const app = bench.onPort.get(port);
      if (app === undefined) {
        return Promise.resolve(undefined);
      }

      const identity = {
        mac: app.mac.toUpperCase(),
        thingName: app.thingName,
        firmware: app.version,
        contract: 1,
        schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
        capabilities: ["identity", "rtc"],
        storage: null,
      };
      return Promise.resolve({ version: app.version, printed: "", identity });
    }
    grantedPorts() {
      return Promise.resolve([]);
    }
    pause() {
      return new Promise<void>((resolve) => setTimeout(resolve, 1));
    }
    now() {
      return Date.now();
    }
  },
}));

vi.mock("@/hooks/iot/useBenchFlash/serial-ambyte-clock", () => ({
  SerialAmbyteClock: class {
    set(epochSeconds: number) {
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

const GROUP_ID = "11111111-1111-4111-8111-111111111111";
const EXPERIMENT = { id: "55555555-5555-4555-8555-555555555555", name: "Canopy run" };
const WIFI_PASSWORD = "sunflower-field-42";
const PRIVATE_KEY = "-----BEGIN PRIVATE KEY-----MIIEvQIBADANBgkqhkiG9w0BAQEFAASC";

/** The settings partition as the backend built it for a thing: the key and the password in it. */
function settingsImage(thingName: string) {
  return new TextEncoder().encode(`NVS${thingName}|${PRIVATE_KEY}|${WIFI_PASSWORD}`);
}

function base64(data: Uint8Array) {
  return btoa(String.fromCharCode(...data));
}

function octetStream(data: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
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

/** A bench Ambyte on its own port; `answersAs` is the thing its app names after the restart. */
function benchAmbyte(index: number, answersAs?: string) {
  const mac = `94:a9:90:1c:2b:3${index}`;
  const member = createDeviceGroupMember({
    name: `Byte ${index}`,
    deviceType: "ambyte",
    serialNumber: mac,
    status: "active",
  });
  const thingName = `ambyte_bench_${index}`;
  const port = fakePort();
  bench.onPort.set(port, { mac, thingName: answersAs ?? thingName, version: "1.3.0" });

  const unit: BenchUnit = {
    id: `unit-${index}`,
    link: "usb",
    source: { kind: "serial", port },
    state: {
      kind: "connected",
      family: "ambyte",
      identity: {
        family: "ambyte",
        deviceId: mac,
        firmwareVersion: "1.3.0",
        storage: null,
        raw: {},
      },
      serial: mac,
      driver: new GenericDeviceDriver(),
    },
  };

  return { member, unit, thingName };
}

function mountBench(ambytes: ReturnType<typeof benchAmbyte>[]) {
  const members: IotDeviceGroupMember[] = ambytes.map(({ member }) => member);
  const thingById = new Map(ambytes.map(({ member, thingName }) => [member.deviceId, thingName]));
  bench.units = ambytes.map(({ unit }) => unit);

  server.mount(contract.iot.getIotDeviceGroup, { body: createDeviceGroupDetail({ id: GROUP_ID }) });
  server.mount(contract.iot.listIotDeviceGroupMembers, { body: members });
  server.mount(contract.iot.getIotDevice, {
    body: (call: SpyCall) =>
      createIotDeviceDetail({
        id: String(call.params.deviceId),
        capabilities: createCapabilities(),
      }),
  });
  server.mount(contract.iot.listIotFirmwareReleases, {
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
  server.mount(contract.iot.downloadIotFirmwareAsset, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="asset"',
    },
    body: () => octetStream(bundle),
  });
  server.mount(contract.iot.listIotDeviceGroupLatestActions, { body: [] });
  server.mount(contract.experiments.listExperiments, { body: [EXPERIMENT] });
  server.mount(contract.experiments.getExperimentLocations, { body: [] });
  const row = createFlashAction({ outcome: "started" });
  server.mount(contract.iot.startDeviceFlash, { body: row });
  server.mount(contract.iot.finishDeviceFlash, { body: row });
  const issue = server.mount(contract.iot.issueIotSettingsImage, {
    body: (call: SpyCall) => {
      const thingName = thingById.get(String(call.params.deviceId)) ?? "";
      return {
        thingName,
        endpoint: "example-ats.iot.eu-central-1.amazonaws.com",
        offset: 0x9000,
        image: base64(settingsImage(thingName)),
        credentialsWriteId: crypto.randomUUID(),
      };
    },
  });
  const finishWrite = server.mount(contract.iot.finishDeviceCredentialsWrite, { body: {} });

  return { issue, finishWrite };
}

/** Everything a person, a log or an error report could see, as text. */
function everythingReported(consoleCalls: unknown[][], cached: unknown[]) {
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
    cached,
    [Object.values(localStorage), Object.values(sessionStorage)],
    [document.body.textContent],
  ]
    .map(text)
    .join("\n");
}

const requestPort = vi.fn<() => Promise<SerialPort>>();
let restoreBlobReading: () => void;
let bundle: Uint8Array;

beforeAll(async () => {
  restoreBlobReading = stubBlobReading();

  const signer = await AppImageSigner.create();
  trusted.push(signer.keyDigest);
  const app = await signer.sign(await buildAppImage({ version: "1.4.0" }));
  bundle = ambyteBundle(ambyteImages(app));
});

afterAll(() => {
  restoreBlobReading();
});

describe("GroupBenchCredentials over real flashes", () => {
  beforeEach(() => {
    vi.mocked(useParams).mockReturnValue({ groupId: GROUP_ID });
    bench.onPort.clear();
    bench.sessions.length = 0;
    requestPort.mockReset();
    vi.stubGlobal("navigator", { ...navigator, serial: { requestPort, getPorts: vi.fn() } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("writes each Ambyte's image in its own turn, goes on past one that names another thing, and lets no secret reach a log, toast, report, storage or the query cache", async () => {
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
    const swapped = benchAmbyte(1, "ambyte_other");
    const written = benchAmbyte(2);
    const { issue, finishWrite } = mountBench([swapped, written]);
    const queryClient = createTestQueryClient();
    const user = userEvent.setup();

    render(<GroupBenchContent />, { queryClient });

    await user.click(
      await screen.findByRole("radio", { name: "iot.groups.bench.credentials.action" }),
    );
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
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "iot.groups.bench.credentials.start:2" }),
      ).toBeEnabled();
    });
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:2" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.rotateAction",
      }),
    );

    await waitFor(
      () => {
        expect(finishWrite.calls).toHaveLength(2);
      },
      { timeout: 5000 },
    );
    expect(
      await screen.findByText("iot.devices.firmware.flash.ambyte.report.wifiJoined:JII-Field"),
    ).toBeInTheDocument();
    expect(issue.calls).toHaveLength(2);
    expect(finishWrite.calls.map((call) => call.body)).toEqual([
      {
        outcome: "failed",
        failure: {
          step: "check_identity",
          code: "THING_NAME_MISMATCH",
          values: { expected: "ambyte_bench_1", reported: "ambyte_other" },
        },
      },
      { outcome: "succeeded" },
    ]);
    expect(
      bench.sessions.map((session) => session.calls.find((call) => call.startsWith("write"))),
    ).toEqual(["write 0,8000,9000,f000,20000", "write 0,8000,9000,f000,20000"]);
    expect(Array.from(bench.sessions.at(-1)?.memory.get(0x9000) ?? [])).toEqual(
      Array.from(settingsImage("ambyte_bench_2")),
    );
    expect(requestPort).not.toHaveBeenCalled();

    const cached = queryClient
      .getQueryCache()
      .getAll()
      .map((query) => query.state.data);
    const reported = everythingReported(consoleCalls, cached);
    expect(reported).not.toContain(WIFI_PASSWORD);
    expect(reported).not.toContain(PRIVATE_KEY);
    for (const thing of ["ambyte_bench_1", "ambyte_bench_2"]) {
      expect(reported).not.toContain(base64(settingsImage(thing)));
    }
  });
});
