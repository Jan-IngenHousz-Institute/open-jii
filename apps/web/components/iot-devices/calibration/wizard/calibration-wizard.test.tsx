import { SerialUnitRestart } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import type { BenchIdentity } from "@/hooks/iot/useBenchIdentification/bench-identification";
import {
  REFERENCE_MAC,
  declaredPort,
  miniParReferencePort,
  referencePort,
  supplyPort,
} from "@/hooks/iot/useCalibrationRig/bench-ports";
import type { FakePort } from "@/hooks/iot/useCalibrationRig/bench-ports";
import type {
  MemberFlashReport,
  MemberFlashed,
  UnitReturn,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { useIotConnections } from "@/hooks/iot/useIotConnections/useIotConnections";
import type * as IotConnectionsModule from "@/hooks/iot/useIotConnections/useIotConnections";
import { releasesNotFound } from "@/test/bench-release";
import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createBenchInstrumentDeclaration,
  createCalibrationDefinition,
  createCalibrationDefinitionDetail,
  createCalibrationDefinitionSummary,
  createCalibrationDefinitionVersion,
  createCalibrationRun,
  createCapabilities,
  createDeviceCalibration,
  createFirmwareRelease,
  createIotDevice,
  createIotDeviceDetail,
  createIotDeviceGroup,
  createMyOrganization,
  createSession,
  createUseSessionResult,
} from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, render, screen, waitFor, within } from "@/test/test-utils";
import type * as FirmwareFamilyModule from "@/util/firmware-family";
import { onlineManager } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { useRouter } from "next/navigation";
import { cloneElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import type {
  CalibrationDefinition,
  CalibrationDefinitionDetail,
  CalibrationDefinitionVersion,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  zAmbitDeviceState,
  zCreateCalibrationRunBody,
  zReportDeviceCalibrationWriteBody,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { serialsMatch, zRegisterIotDeviceFields } from "@repo/api/domains/iot/iot.schema";
import type { IotDevice, IotDeviceDetail } from "@repo/api/domains/iot/iot.schema";
import { useSession } from "@repo/auth/client";
import type { IReopenableTransportAdapter, ITransportAdapter } from "@repo/iot";
import {
  AmbitDriver,
  GenericDeviceDriver,
  KIPRIM_COMMANDS,
  KiprimDcSource,
  MINIPAR_SERIAL_PROTOCOL,
  MiniParDriver,
  MiniParReference,
  MicroPythonParReference,
  MultispeqDriver,
  STORED_READ_TIMEOUT_MS,
} from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationWizard } from "./calibration-wizard";

vi.mock("@/hooks/iot/useIotConnections/useIotConnections", () => ({
  useIotConnections: vi.fn(),
}));

const mockOpenSerialPort = vi.fn<() => Promise<IReopenableTransportAdapter>>();
const mockCreateAdapter = vi.fn<() => Promise<ITransportAdapter>>();

vi.mock("@/hooks/iot/useIotCommunication/useIotCommunication", () => ({
  openSerialPort: () => mockOpenSerialPort(),
  createAdapter: () => mockCreateAdapter(),
}));

// Plotly has no business in jsdom; the chart's own tests cover what it is given. Mocked at
// the wrapper, because that is where the dynamic import happens, and so that a chart added
// to the capture or the review later costs this suite nothing.
/** A fake flasher: the test's script decides how a flash ends, and each call is noted. */
const flashes = vi.hoisted(() => {
  const state: {
    script?: (report: MemberFlashReport) => Promise<MemberFlashed>;
    calls: { deviceId: string; serialNumber: string; release: string; port: unknown }[];
  } = { calls: [] };
  return state;
});

vi.mock("@/hooks/iot/useGroupBenchFlash/bench-member-flasher", () => ({
  BenchMemberFlasher: class {
    /** Passes any release: what the check refuses is proven in its own tests. */
    check(_member: unknown, { version }: { version: string }) {
      return Promise.resolve({ outcome: "passed", release: { tag: version, version } });
    }
    flash(
      member: { deviceId: string; serialNumber: string; source: { kind: string; port?: unknown } },
      write: { release: { version: string } },
      report: MemberFlashReport,
    ) {
      flashes.calls.push({
        deviceId: member.deviceId,
        serialNumber: member.serialNumber,
        release: write.release.version,
        port: member.source.port,
      });
      if (flashes.script === undefined) throw new Error("no flash script");
      return flashes.script(report);
    }
    offer() {
      return undefined;
    }
  },
}));

const boots = vi.hoisted(() => {
  const state: { identity?: BenchIdentity | Promise<BenchIdentity>; ports: unknown[] } = {
    ports: [],
  };
  return state;
});

// The unit's ROM bootloader; the sitting only hands it the port.
vi.mock("@repo/iot/flash/web/esptool-bootloader", () => ({
  EsptoolBootloader: class {
    constructor(readonly port: unknown) {}
  },
}));

vi.mock("@/hooks/iot/useBenchIdentification/bench-identification", () => ({
  BenchIdentification: class {
    constructor(bootloader: { port: unknown }) {
      boots.ports.push(bootloader.port);
    }
    run() {
      if (boots.identity === undefined) throw new Error("no bootloader script");
      return Promise.resolve(boots.identity);
    }
  },
}));

const switchedOn = vi.hoisted(() => ({ families: ["ambit"] }));

// Keeps the MiniPAR's bench flash off unless a test wants it, so most sittings flash nothing.
vi.mock("@/util/firmware-family", async (importOriginal) => {
  const actual = await importOriginal<typeof FirmwareFamilyModule>();
  return {
    ...actual,
    isBenchFlashFamily: (family: string) => switchedOn.families.includes(family),
    FLASHABLE_RELEASE: { ...actual.FLASHABLE_RELEASE, minipar: () => true },
  };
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

vi.mock("@/components/charts/scatter-chart", () => ({
  ScatterChart: () => <div data-testid="scatter" />,
}));

vi.mock("@/components/iot-devices/calibration/result/calibration-block-chart", () => ({
  CalibrationBlockChart: () => <div data-testid="block-chart" />,
}));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";
const SERIAL = "A4:CF:12:AA:93:B0";

/** A MiniPAR reports the PAR coefficients it holds once, when it connects. */
const ON_CONNECT = ["get_cal_par"];

/**
 * A MiniPAR console: `par_raw` answers a reading, calibration writers echo
 * the value and the readback reports what they stored. Every line the wizard
 * sends is kept so the test can assert the exact console traffic a bench
 * session produces. Given a MAC, it answers a JSON `hello` with the envelope
 * whose header carries it, as the firmware does; without one it refuses it.
 */
interface MiniparConsoleOptions {
  calibratedPar?: number;
  mac?: string;
  /** Commands the unit never answers. */
  silent?: string[];
  /** What the unit keeps of a name it is sent; a faithful one keeps all of it. */
  keepName?: (name: string) => string;
  storedName?: string;
}

function miniparConsole(
  readings: number[],
  {
    calibratedPar = 398.1,
    mac,
    silent = [],
    keepName = (name) => name,
    storedName = "Bench-7",
  }: MiniparConsoleOptions = {},
) {
  const sent: string[] = [];
  const firstSentAt = new Map<string, number>();
  const queue = [...readings];
  const stored = {
    slope: 1,
    intercept: 0,
    name: storedName,
    channels: new Map([
      [0, 1],
      [1, 1],
    ]),
  };
  let deliver: ((data: string) => void) | undefined;

  function reply(line: string): string {
    if (line === JSON.stringify(MINIPAR_SERIAL_PROTOCOL) && mac !== undefined) {
      return `{"device_name":"MiniPAR","device_version":"1.1","device_id":"${mac}","device_battery":"NaN","device_firmware":1.05,"sample":[{"protocol_id":"NaN","set":[{"device":"MiniPAR","version":"1.1"}]}]}7A1E3AA1\n`;
    }
    const [command, value, channelValue] = line.split(",");
    switch (command) {
      case "set_name":
        stored.name = keepName(line.slice(line.indexOf(",") + 1));
        return `\n${stored.name}\n`;
      case "par_raw":
        return `\n${(queue.shift() ?? 0).toFixed(2)}\n`;
      case "par":
        return `\n${calibratedPar.toFixed(2)}\n`;
      case "cal_par_slope":
        stored.slope = Number(value);
        return `\n${value}\n`;
      case "cal_par_intercept":
        stored.intercept = Number(value);
        return `\n${value}\n`;
      case "get_cal_par":
        return `\nslope=${stored.slope.toFixed(6)},intercept=${stored.intercept.toFixed(6)}\n`;
      case "set_spec_coeff":
        stored.channels.set(Number(value), Number(channelValue));
        return `{"spectrometer_coeff":{"channel":${value},"value":${Number(channelValue).toFixed(6)}}}\n`;
      case "get_spec_coeff":
        return `\n${[...stored.channels.values()].map((held) => held.toFixed(6)).join(",")}\n`;
      case "hello":
        return "\nMiniPAR,1.03\n";
      case "get_name":
        return `\n${stored.name}\n`;
      default:
        return "error:unknown_command\n";
    }
  }

  const transport: ITransportAdapter = {
    isConnected: () => true,
    send: (payload) => {
      const line = payload.trim();
      sent.push(line);
      if (!firstSentAt.has(line)) firstSentAt.set(line, Date.now());
      if (silent.includes(line)) return Promise.resolve();
      const answer = reply(line);
      setTimeout(() => deliver?.(answer), 0);
      return Promise.resolve();
    },
    onDataReceived: (callback) => {
      deliver = callback;
    },
    onStatusChanged: () => undefined,
    disconnect: () => Promise.resolve(),
  };

  return { transport, sent, firstSentAt };
}

/**
 * An Ambit console as the firmware behaves: hello wakes it, the gain writer answers nothing
 * and a reboot prints the coefficients the unit now holds.
 */
function ambitWriteConsole() {
  const sent: string[] = [];
  const stored = { spec: 1 };
  let deliver: ((data: string) => void) | undefined;

  function reply(line: string): string {
    const [command, value] = line.split(",");
    switch (command) {
      case "hello":
        return "NEW AmbitV003 Ready\n";
      case "set_spec":
        stored.spec = Number(value);
        return "";
      case "reboot":
        return [
          "rst:0x1 boot:0x13",
          "Calibration: ADPD: 0\t0\t0\t0\t0\t0",
          `Calibration: Name:AmbitV003 Actinic:1.0000 Spec:${stored.spec.toFixed(4)} Emit:0.9910`,
          "FW: MAC:A0:B1:C2:D3:E4:F5\tSize:1245184\tDate:Mar  5 2026",
          "FW: 1.3.0",
          "",
        ].join("\n");
      default:
        return "BAD COMMAND\n";
    }
  }

  const transport: ITransportAdapter = {
    isConnected: () => true,
    send: (payload) => {
      const line = payload.trim();
      sent.push(line);
      const answer = reply(line);
      setTimeout(() => deliver?.(answer), 0);
      return Promise.resolve();
    },
    onDataReceived: (callback) => {
      deliver = callback;
    },
    onStatusChanged: () => undefined,
    disconnect: () => Promise.resolve(),
  };

  return { transport, sent };
}

const DEFINITION = createCalibrationDefinition({ id: DEFINITION_ID, family: "minipar" });

const REPLACED_AT = "2026-09-02T08:00:00.000Z";
const PAR_AND_SPEC = {
  par: { coefficients: { slope: 0.96, intercept: -1.08 } },
  spec: { coefficients: { channel_coefficients: [0.0078, 0.0081] } },
};

/** The boot dump in the firmware's shape, carrying what the unit holds by then. */
function ambitBootDump(stored: { spec: number; act: number; name: string }): string {
  return [
    "rst:0x1 boot:0x13",
    "Calibration: ADPD: 1021\t987\t1103\t954\t1200\t1015",
    "Calibration: Act_50:983\tAct_100:2032\tAct_150:3121\tAct_200:4174\tAct_250:5233",
    `Calibration: Name:${stored.name}\tActinic:${stored.act.toFixed(6)}\tSpec:${stored.spec.toFixed(6)}` +
      "\tEmit:0.991000\tSun:1.000000\tTemp_offset:-0.350000\tTemp_slope:1.002000",
    `MLX: ${Array.from({ length: 14 }, (_, index) => 100 + index).join("\t")}\t`,
    "FW: MAC:f5e4d3c2b1a0\tSize:1245184\tDate:Mar  5 2026",
    "FW: 1.1.4",
    "",
  ].join("\n");
}

interface AmbitConsoleOptions {
  /** What each restart prints in turn: null for the unit's own dump, "" for nothing at all. */
  restarts?: (string | null)[];
  /** Firmware that refuses the PAR gain says so in the settle, and stores nothing. */
  refusesSpec?: boolean;
}

/**
 * An Ambit console on v1.1.4: the gain writers answer nothing, `reboot` prints the dump,
 * and `get_spec_cal` is a command this build does not know. Restarts past the scripted
 * ones print the dump.
 */
function ambitConsole({ restarts = [], refusesSpec = false }: AmbitConsoleOptions = {}) {
  const sent: string[] = [];
  const stored = { spec: 1, act: 1, name: "Ambit 01" };
  const scripted = [...restarts];
  let deliver: ((data: string) => void) | undefined;

  function reply(line: string): string {
    const [command, value] = line.split(",");
    switch (command) {
      case "hello":
        return "NEW Ambit 01 Ready\n";
      case "reboot":
        return scripted.shift() ?? ambitBootDump(stored);
      case "get_par":
        return "398.2\n1,2,3,4,5,6,7,8,9,10\n";
      case "set_spec":
        if (refusesSpec) return "Spec out of range\n";
        stored.spec = Number(value);
        return "";
      // Silent, and only in the dump once the unit restarts.
      case "set_name":
        stored.name = line.slice(line.indexOf(",") + 1);
        return "";
      default:
        return "BAD COMMAND\n";
    }
  }

  const transport: ITransportAdapter = {
    isConnected: () => true,
    send: (payload) => {
      const line = payload.trim();
      sent.push(line);
      const answer = reply(line);
      if (answer !== "") setTimeout(() => deliver?.(answer), 0);
      return Promise.resolve();
    },
    onDataReceived: (callback) => {
      deliver = callback;
    },
    onStatusChanged: () => undefined,
    disconnect: () => Promise.resolve(),
  };

  return { transport, sent };
}

const AMBIT_DEFINITION = createCalibrationDefinition({
  id: DEFINITION_ID,
  family: "ambit",
  captureProcedure: {
    instruments: [{ role: "dut" }],
    steps: [
      {
        kind: "sweep",
        series: "par_sweep",
        stimulus: {
          operator: "Expose the sensor to {value} light and wait for it to settle",
          values: ["bright"],
        },
        read: [
          { instrument: "dut", command: "get_par", as: "par" },
          { operator: "Enter the reference meter reading", as: "par_ref", type: "number" },
        ],
      },
    ],
  },
  outputSchema: { blocks: { par: { spec: { type: "number", min: 0.1, max: 10 } } } },
});

/** A MultispeQ's SPAD calibration cut down to its gain step and one card panel. */
const SPAD_DEFINITION = createCalibrationDefinition({
  id: DEFINITION_ID,
  family: "multispeq",
  captureProcedure: {
    instruments: [{ role: "dut" }],
    protocols: {
      auto_blank: [{ _protocol_set_: [{ label: "gain", auto_blank: [[2, 2, 3, 100, 10000]] }] }],
      spad: [{ _protocol_set_: [{ label: "spad", spad: [[2, 3, 6], [-1]] }] }],
    },
    steps: [
      {
        kind: "read",
        series: "gain",
        prompt: "Clamp panel 9 of the cards.",
        read: [{ instrument: "dut", protocol: "auto_blank", as: "gain" }],
      },
      {
        kind: "read",
        series: "panel_2",
        prompt: "Clamp panel 2 of the cards.",
        read: [
          { operator: "Enter the SPAD value printed on panel 2", as: "spad_ref", type: "number" },
          { instrument: "dut", protocol: "spad", as: "spad" },
        ],
      },
    ],
  },
  outputSchema: {
    blocks: {
      spad: { offset: { type: "number" }, scale: { type: "number" }, yint: { type: "number" } },
    },
  },
});

/** A MultispeQ on the port, registered by its full address, that answers every protocol it is sent. */
function attachMultispeq() {
  const sent: string[] = [];
  let deliver: ((data: string) => void) | undefined;
  const transport: ITransportAdapter = {
    isConnected: () => true,
    send: (payload) => {
      sent.push(payload.trim());
      if (payload.startsWith("[")) {
        const measurement = '{"sample":[{"set":[{"label":"gain","data_raw":[]}]}]}';
        setTimeout(() => deliver?.(`${measurement}0123ABCD\n`), 0);
      }
      return Promise.resolve();
    },
    onDataReceived: (callback) => {
      deliver = callback;
    },
    onStatusChanged: () => undefined,
    disconnect: () => Promise.resolve(),
  };
  const driver = new MultispeqDriver();
  driver.initialize(transport);
  mountConnections({
    connections: [
      {
        id: "conn-1",
        label: "MultispeQ",
        family: "multispeq",
        identity: { family: "multispeq", deviceId: "0a:1b:2c:3d", raw: {} },
        driver,
      },
    ],
  });
  return { sent };
}

/** The same bench, checked once after the write: calibrated PAR beside the reference. */
const DEFINITION_WITH_CHECK = createCalibrationDefinition({
  id: DEFINITION_ID,
  family: "minipar",
  captureProcedure: {
    ...DEFINITION.captureProcedure,
    verify: [
      {
        kind: "read",
        series: "par_check",
        prompt: "Keep both sensors in the same light for the check reading.",
        read: [
          { instrument: "dut", command: "par", as: "par" },
          { operator: "Enter the reference meter reading", as: "par_ref", type: "number" },
        ],
      },
    ],
  },
});

const SWEEP_CURRENTS = [0.8, 2.4, 0];

/** The same bench with the lamp and the reference on their own ports: no reading is typed in. */
const AUTOMATED_DEFINITION = createCalibrationDefinition({
  id: DEFINITION_ID,
  family: "minipar",
  captureProcedure: {
    instruments: [
      { role: "dut" },
      { role: "lamp", handshake: new KiprimDcSource().identityToken },
      { role: "par_ref", handshake: new MicroPythonParReference().identityToken },
    ],
    steps: [
      {
        kind: "sweep",
        series: "par_sweep",
        stimulus: { instrument: "lamp", set: "current_a", values: SWEEP_CURRENTS },
        read: [
          { instrument: "dut", command: "par_raw", as: "par_raw" },
          { instrument: "par_ref", command: "par", as: "par_ref" },
        ],
      },
    ],
  },
});

/** The name step on its own, the way the seeded Ambit calibration opens. */
function namingDefinition(family: "minipar" | "ambit") {
  return createCalibrationDefinition({
    id: DEFINITION_ID,
    family,
    captureProcedure: {
      instruments: [{ role: "dut" }],
      steps: [
        {
          kind: "read",
          series: "unit_name",
          read: [{ instrument: "dut", command: "set_name,{device.name}", as: "name" }],
        },
      ],
    },
  });
}

/** One reading under a lamp the procedure drives, and the same steps on another supply. */
const lamp = { role: "lamp", handshake: new KiprimDcSource().identityToken };
const LAMP_PROCEDURE: CalibrationDefinition["captureProcedure"] = {
  instruments: [{ role: "dut" }, lamp],
  steps: [
    {
      kind: "sweep",
      series: "par_sweep",
      stimulus: { instrument: "lamp", set: "current_a", values: [0.8] },
      read: [
        { instrument: "dut", command: "par_raw", as: "par_raw" },
        { operator: "Enter the reference meter reading", as: "par_ref", type: "number" },
      ],
    },
  ],
};
const OTHER_RIG: CalibrationDefinition["captureProcedure"] = {
  ...LAMP_PROCEDURE,
  instruments: [{ role: "dut" }, { ...lamp, model: "another supply" }],
};

/** A definition's procedure released as the given version, as the version route answers. */
function releasedAs(definition: CalibrationDefinition, version = 1): CalibrationDefinitionVersion {
  return createCalibrationDefinitionVersion({
    definitionId: definition.id,
    version,
    captureProcedure: definition.captureProcedure,
    script: definition.script,
    outputSchema: definition.outputSchema,
  });
}

/** Calibrate on a device runs the released version; only the draft's own page reads the definition. */
function mountProcedure(definition: CalibrationDefinition) {
  server.mount(contract.iot.getCalibrationDefinition, { body: definition });
  return server.mount(contract.iot.getCalibrationVersionForFirmware, {
    body: releasedAs(definition),
  });
}

/**
 * The device's record as Connect reads it, for whichever device is asked. The path a lookup is
 * sent to matches it too, so a test that mounts a lookup does it after this.
 */
function mountDeviceDetail(overrides: Partial<IotDeviceDetail> = {}) {
  return server.mount(contract.iot.getIotDevice, {
    body: ({ params }: SpyCall) =>
      createIotDeviceDetail({ id: String(params.deviceId), ...overrides }),
  });
}

type Connections = ReturnType<typeof useIotConnections>;

function mountConnections(overrides: Partial<Connections> = {}): Connections {
  const connections: Connections = {
    connections: [],
    isConnecting: false,
    error: null,
    connect: vi.fn(() => Promise.resolve()),
    disconnectDevice: vi.fn(() => Promise.resolve()),
    disconnectAll: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
  vi.mocked(useIotConnections).mockReturnValue(connections);
  return connections;
}

/**
 * Connects a MiniPAR whose identity is the one its driver reads off the console, so a test of
 * what the unit reports goes through the driver's own serial read. Without a MAC the console
 * refuses the read, as firmware without the JSON protocol would.
 */
async function connectMiniPar(readings: number[], mac?: string) {
  const console = miniparConsole(readings, { mac });
  const driver = new MiniParDriver({
    timeoutMs: 500,
    protocolTimeoutMs: 500,
    serialTimeoutMs: 100,
  });
  driver.initialize(console.transport);
  const identity = await driver.getDeviceIdentity();
  mountConnections({
    connections: [
      { id: `conn-${mac ?? "none"}`, label: "MiniPAR", family: "minipar", identity, driver },
    ],
  });
  return console;
}

/** `deviceId` is only set where identity is the subject; without it the unit reported none. */
function attachMiniPar(readings: number[], deviceId?: string, firmwareVersion?: string) {
  const console = miniparConsole(readings);
  const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
  driver.initialize(console.transport);
  const connections = mountConnections({
    connections: [
      {
        id: crypto.randomUUID(),
        label: "MiniPAR",
        family: "minipar",
        identity: { family: "minipar", deviceId, firmwareVersion, raw: {} },
        driver,
      },
    ],
  });
  return { ...console, driver, connections };
}

function renderWizard(onClose = vi.fn()) {
  render(
    <CalibrationWizard
      deviceId={DEVICE_ID}
      family="minipar"
      serialNumber={SERIAL}
      onClose={onClose}
    />,
  );
  return onClose;
}

/** The id a write report names its write by. */
const writeIdOf = zReportDeviceCalibrationWriteBody.pick({ writeId: true });
const exchangesOf = zReportDeviceCalibrationWriteBody.pick({ exchanges: true });
const sittingOf = zCreateCalibrationRunBody.pick({ sittingId: true });
const nameOf = zRegisterIotDeviceFields.pick({ name: true });

/** Write to device opens a confirmation; its Write is what writes. */
async function writeToDevice() {
  await userEvent.click(
    await screen.findByRole("button", { name: "iot.calibration.write.action" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "iot.calibration.write.confirm.action" }),
  );
}

/** Fails the commands that start with any of these, as a unit that stops answering them. */
function refuseCommands(console: { transport: ITransportAdapter }) {
  const refused: string[] = [];
  const { send } = console.transport;
  console.transport.send = (payload) =>
    refused.some((command) => payload.startsWith(command))
      ? Promise.reject(new Error("The device stopped answering"))
      : send(payload);
  return refused;
}

/** Choose the procedure, pass the connect step, and answer all three points. */
async function captureThreePoints() {
  await userEvent.click(await screen.findByRole("radio"));
  await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
  await screen.findByText("iot.calibration.connect.connected");
  await pressNext();
  await answerThreePoints();
}

async function answerThreePoints() {
  for (const reference of ["402.12", "142.92", "6.92"]) {
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
    );
    await userEvent.type(await screen.findByRole("textbox"), reference);
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
    // Every point the operator sets up is offered back before the sweep moves on.
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
    );
  }
}

async function pressNext() {
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
  });
  await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
}

async function pressRetry() {
  await userEvent.click(
    await screen.findByRole("button", { name: "iot.calibration.capture.retry" }),
  );
}

/** Lets a test open bench ports: the browser supports them, and each open answers as queued. */
function withSerialPorts() {
  beforeEach(() => {
    Object.defineProperty(navigator, "serial", { value: {}, configurable: true });
    mockOpenSerialPort.mockReset();
    mockCreateAdapter.mockReset();
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "serial");
  });
}

async function connectLamp() {
  const supply = supplyPort();
  mockOpenSerialPort.mockResolvedValueOnce(supply.transport);
  await userEvent.click(
    await screen.findByRole("button", { name: "iot.calibration.connect.roleAction" }),
  );
  await screen.findByText("iot.calibration.connect.roleConnected");
  return supply;
}

// Each test drives a whole procedure through the wizard, about a second locally and several times
// that while CI runs every package's suite at once.
describe("CalibrationWizard", { timeout: 20_000 }, () => {
  beforeEach(() => {
    switchedOn.families = ["ambit"];
    server.mount(contract.iot.listMyBenchInstrumentDeclarations, { body: [] });
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [createCalibrationDefinitionSummary({ id: DEFINITION_ID, family: "minipar" })],
    });
    mountProcedure(DEFINITION);
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    server.mount(contract.iot.getRunDeviceCalibration, { body: null });
    mountDeviceDetail();
  });

  it("runs the manual MiniPAR procedure from choosing it to a confirmed, checked write", async () => {
    mountProcedure(DEFINITION_WITH_CHECK);
    const console = miniparConsole([420, 150, 8.33], { mac: SERIAL });
    const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    driver.initialize(console.transport);

    vi.mocked(useIotConnections).mockReturnValue({
      connections: [
        {
          id: "conn-1",
          label: "MiniPAR",
          ordinal: 1,
          family: "minipar",
          identity: {
            family: "minipar",
            name: "MiniPAR",
            deviceId: SERIAL,
            firmwareVersion: "1.03",
            raw: {},
          },
          driver,
        },
      ],
      isConnecting: false,
      error: null,
      connect: vi.fn(() => Promise.resolve()),
      disconnectDevice: vi.fn(() => Promise.resolve()),
      disconnectAll: vi.fn(() => Promise.resolve()),
    });

    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
    });

    const onClose = vi.fn();
    render(
      <CalibrationWizard
        deviceId={DEVICE_ID}
        family="minipar"
        serialNumber={SERIAL}
        onClose={onClose}
      />,
    );

    // Choose the procedure.
    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    // The device is already on the page; move on.
    expect(await screen.findByText("iot.calibration.connect.connected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    // Three light levels: acknowledge the instruction, type the reference, keep the point.
    for (const reference of ["402.12", "142.92", "6.92"]) {
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
      );
      await userEvent.type(await screen.findByRole("textbox"), reference);
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
      );
    }

    // Review what came back and approve it.
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );

    // Write it to the device.
    await writeToDevice();
    expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();

    // The procedure's check: acknowledge the instruction, read the device, type the reference.
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
    );
    await userEvent.type(await screen.findByRole("textbox"), "398.5");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
    );
    expect(await screen.findByText("398.5")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));

    await waitFor(() => {
      expect(screen.getByText("iot.calibration.done.writtenHint")).toBeInTheDocument();
    });
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));
    expect(onClose).toHaveBeenCalled();

    // The submission carried the three captured rows and the device's version.
    expect(createSpy.params.deviceId).toBe(DEVICE_ID);
    // The write goes on record before the check, with what the device said about
    // itself afterwards; the check's readings follow in a second report.
    expect(reportSpy.callCount).toBe(2);
    expect(reportSpy.calls[0].body).toMatchObject({
      writeResults: { par: { verified: true } },
      exchanges: {
        par: [
          { command: "get_cal_par" },
          { command: "cal_par_slope,0.96" },
          { command: "cal_par_intercept,-1.08" },
          { command: "get_cal_par" },
        ],
      },
      postInfo: { helloReply: "MiniPAR,1.03", deviceName: "Bench-7" },
    });
    expect(reportSpy.calls[0].body).not.toHaveProperty("verification");
    const { writeId } = writeIdOf.parse(reportSpy.calls[0].body);
    expect(reportSpy.body).toMatchObject({
      writeId,
      writeResults: { par: { verified: true } },
      verification: { par_check: [{ par: 398.1, par_ref: 398.5 }] },
      postInfo: { helloReply: "MiniPAR,1.03", deviceName: "Bench-7" },
    });

    // The console saw what the unit held, three raw reads, both coefficient writers between two
    // reads of the pair, the identity read for the record with its serial, then the check's calibrated
    // read, in order.
    expect(console.sent).toEqual([
      ...ON_CONNECT,
      "par_raw",
      "par_raw",
      "par_raw",
      "get_cal_par",
      "cal_par_slope,0.96",
      "cal_par_intercept,-1.08",
      "get_cal_par",
      "hello",
      "get_name",
      JSON.stringify(MINIPAR_SERIAL_PROTOCOL),
      "par",
    ]);
  });

  it("stops with the reason when the operator declines a required step", async () => {
    const console = miniparConsole([420]);
    const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    driver.initialize(console.transport);
    vi.mocked(useIotConnections).mockReturnValue({
      connections: [
        {
          id: "conn-1",
          label: "MiniPAR",
          family: "minipar",
          identity: { family: "minipar", raw: {} },
          driver,
        },
      ],
      isConnecting: false,
      error: null,
      connect: vi.fn(() => Promise.resolve()),
      disconnectDevice: vi.fn(() => Promise.resolve()),
      disconnectAll: vi.fn(() => Promise.resolve()),
    });
    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun(),
    });

    render(
      <CalibrationWizard
        deviceId={DEVICE_ID}
        family="minipar"
        serialNumber={SERIAL}
        onClose={vi.fn()}
      />,
    );

    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
    await screen.findByText("iot.calibration.connect.connected");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.decline" }),
    );

    expect(await screen.findByText("iot.calibration.capture.aborted")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.calibration.capture.retry" }),
    ).toBeInTheDocument();
    expect(createSpy.called).toBe(false);
    expect(console.sent).toEqual(ON_CONNECT);

    // Retrying stays on the capture step, so it has to start the procedure
    // itself: the first prompt comes back and the device is read again.
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.retry" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
    );
    await userEvent.type(await screen.findByRole("textbox"), "402.12");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
    );

    await waitFor(() => {
      expect(console.sent).toEqual([...ON_CONNECT, "par_raw"]);
    });
    expect(screen.queryByText("iot.calibration.capture.aborted")).toBeNull();
  });

  // A filter that slipped or a reference that had not settled is only correctable here,
  // and one bad reading must not cost the whole session.
  it("takes a reading again and sends the second one, keeping the first as evidence", async () => {
    const device = attachMiniPar([420, 999, 150, 8.33]);
    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    renderWizard();

    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
    await screen.findByText("iot.calibration.connect.connected");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    // The first point is taken, rejected, and taken again at the same setpoint.
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
    );
    await userEvent.type(await screen.findByRole("textbox"), "402.12");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.retakeReading" }),
    );

    for (const reference of ["402.12", "142.92", "6.92"]) {
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
      );
      await userEvent.type(await screen.findByRole("textbox"), reference);
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
      );
    }

    await screen.findByRole("button", { name: "iot.calibration.review.approve" });

    expect(createSpy.body).toMatchObject({
      payload: {
        par_sweep: [
          { stimulus: "bright", par_raw: 999, par_ref: 402.12 },
          { stimulus: "medium", par_raw: 150, par_ref: 142.92 },
          { stimulus: "dim", par_raw: 8.33, par_ref: 6.92 },
        ],
        par_sweep_retaken: [{ stimulus: "bright", par_raw: 420, par_ref: 402.12 }],
      },
    });
    // The device was read four times for three points.
    expect(device.sent).toEqual([...ON_CONNECT, "par_raw", "par_raw", "par_raw", "par_raw"]);
  });

  it("offers to connect when no device is attached, and can go back to choosing", async () => {
    Object.defineProperty(navigator, "serial", { value: {}, configurable: true });
    const connections = mountConnections();
    renderWizard();

    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    expect(await screen.findByText("iot.calibration.connect.hint")).toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.connect.action" }),
    );
    expect(connections.connect).toHaveBeenCalledWith("serial");
    expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.back" }));
    expect(await screen.findByText("iot.calibration.choose.hint")).toBeInTheDocument();
    Reflect.deleteProperty(navigator, "serial");
  });

  it("explains why the port cannot be opened in this browser", async () => {
    mountConnections({ error: "Port is already in use" });
    renderWizard();

    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    expect(
      await screen.findByText("iot.calibration.connect.unsupportedBrowser"),
    ).toBeInTheDocument();
    expect(screen.getByText("Port is already in use")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.calibration.connect.action" })).toBeDisabled();
  });

  it("rejects a run without writing anything to the device", async () => {
    const console = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.rejectCalibrationRun, {
      body: createCalibrationRun({ status: "rejected" }),
    });
    const onClose = renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.reject" }),
    );

    expect(await screen.findByText("iot.calibration.done.rejectedHint")).toBeInTheDocument();
    expect(console.sent).toEqual([...ON_CONNECT, "par_raw", "par_raw", "par_raw"]);
    // On the device's own page the run is already where it is kept.
    expect(screen.queryByText(/iot\.calibration\.done\.keptOnDevice/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));
    expect(onClose).toHaveBeenCalled();
  });

  // The platform has no calibration for this unit, so what it held when it connected is
  // what the new coefficients are read against.
  it("compares the review with what a MiniPAR reported holding when it connected", async () => {
    attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    renderWizard();

    await captureThreePoints();
    await screen.findByRole("button", { name: "iot.calibration.review.approve" });

    // The console holds a slope of 1 and an intercept of 0, so the slope reads against 1 and
    // the intercept's move from 0 draws the caution.
    expect(await screen.findAllByText("iot.calibration.review.previousFromUnit")).toHaveLength(2);
    expect(screen.getByText("iot.calibration.review.caution")).toBeInTheDocument();
  });

  it("does not ask an Ambit plugged into a MiniPAR wizard for MiniPAR coefficients", async () => {
    const device = miniparConsole([]);
    const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    driver.initialize(device.transport);
    mountConnections({
      connections: [
        {
          id: "conn-1",
          label: "Ambit",
          family: "ambit",
          identity: { family: "ambit", raw: {} },
          driver,
        },
      ],
    });
    renderWizard();

    await userEvent.click(await screen.findByRole("radio"));
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

    expect(device.sent).not.toContain("get_cal_par");
  });

  it("holds the first reading back no longer than the read's own timeout when the unit is silent", async () => {
    const device = miniparConsole([420, 150, 8.33], { silent: ["get_cal_par"] });
    const driver = new MiniParDriver();
    driver.initialize(device.transport);
    mountConnections({
      connections: [
        {
          id: "conn-1",
          label: "MiniPAR",
          family: "minipar",
          identity: { family: "minipar", raw: {} },
          driver,
        },
      ],
    });
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    renderWizard();

    await captureThreePoints();
    await screen.findByRole("button", { name: "iot.calibration.review.approve" });

    const askedAt = device.firstSentAt.get("get_cal_par") ?? Number.NaN;
    const firstReadAt = device.firstSentAt.get("par_raw") ?? Number.NaN;
    expect(firstReadAt - askedAt).toBeLessThan(STORED_READ_TIMEOUT_MS + 500);
    // Nothing came back, so the coefficients read against the platform's record alone.
    expect(screen.queryByText("iot.calibration.review.previousFromUnit")).toBeNull();
    expect(screen.getAllByText("iot.calibration.review.previousUnknown")).toHaveLength(2);
  });

  // Through the page's own connections, which are what keeps and clears the reason.
  describe("a unit whose port does not open", () => {
    const BUSY = "Failed to open serial port";
    withSerialPorts();

    beforeEach(async () => {
      const { useIotConnections: ownConnections } = await vi.importActual<
        typeof IotConnectionsModule
      >("@/hooks/iot/useIotConnections/useIotConnections");
      vi.mocked(useIotConnections).mockImplementation(ownConnections);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
    });

    afterEach(() => {
      vi.mocked(console.error).mockRestore();
      mountConnections();
    });

    /** A MiniPAR on a port of its own, whose cable the test can pull. */
    function pluggedUnit(readings: number[]) {
      const { transport } = miniparConsole(readings, { mac: SERIAL });
      let report: ((connected: boolean) => void) | undefined;
      const adapter: ITransportAdapter = {
        ...transport,
        onStatusChanged: (callback) => {
          report = callback;
        },
      };
      return { adapter, pull: () => act(() => report?.(false)) };
    }

    async function pressConnect() {
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.connect.action" }),
      );
    }

    async function pressReconnect() {
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.reconnect" }),
      );
    }

    /** Connects a unit on the second attempt, the first one having found its port taken. */
    async function connectAfterRefusal(readings: number[]) {
      const unit = pluggedUnit(readings);
      mockCreateAdapter.mockRejectedValueOnce(new Error(BUSY)).mockResolvedValueOnce(unit.adapter);
      renderWizard();
      await userEvent.click(await screen.findByRole("radio"));
      await pressNext();
      await pressConnect();
      expect(await screen.findByText(BUSY)).toBeInTheDocument();
      await pressConnect();
      await screen.findByText("iot.calibration.connect.connected");
      return unit;
    }

    /** Fails one Reconnect, then holds the next one while its port opens. */
    async function reconnectAfterFailure() {
      mockCreateAdapter.mockRejectedValueOnce(new Error(BUSY));
      await pressReconnect();
      expect(await screen.findByText(BUSY)).toBeInTheDocument();

      const opening = Promise.withResolvers<ITransportAdapter>();
      mockCreateAdapter.mockReturnValueOnce(opening.promise);
      await pressReconnect();
      expect(screen.queryByText(BUSY)).toBeNull();
      expect(
        screen.getByRole("button", { name: "iot.calibration.write.reconnect" }),
      ).toBeDisabled();
      act(() => opening.resolve(pluggedUnit([]).adapter));
    }

    it("says on the capture step why a Reconnect failed, until the next one, and not why an earlier Connect did", async () => {
      const unit = await connectAfterRefusal([420]);
      await pressNext();
      await screen.findByRole("button", { name: "iot.calibration.capture.stop" });
      unit.pull();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));

      await screen.findByRole("button", { name: "iot.calibration.write.reconnect" });
      expect(screen.queryByText(BUSY)).toBeNull();
      await reconnectAfterFailure();

      expect(
        await screen.findByRole("button", { name: "iot.calibration.capture.retry" }),
      ).toBeInTheDocument();
      expect(screen.queryByText(BUSY)).toBeNull();
    });

    it("says on the write step why a Reconnect failed, until the next one, and not why an earlier Connect did", async () => {
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 201,
        body: createDeviceCalibration({ deviceId: DEVICE_ID }),
      });
      const unit = await connectAfterRefusal([420, 150, 8.33]);
      await pressNext();
      await answerThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
      await screen.findByRole("button", { name: "iot.calibration.write.action" });
      unit.pull();

      await screen.findByRole("button", { name: "iot.calibration.write.reconnect" });
      expect(screen.queryByText(BUSY)).toBeNull();
      await reconnectAfterFailure();

      expect(
        await screen.findByRole("button", { name: "iot.calibration.write.action" }),
      ).toBeInTheDocument();
      expect(screen.queryByText(BUSY)).toBeNull();
    });
  });

  describe("the review of a computed run", () => {
    it("offers Approve on a run of a released calibration", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await captureThreePoints();

      expect(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      ).toBeEnabled();
      expect(screen.getByText("iot.calibration.review.hint")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.review.testRun")).toBeNull();
    });

    it("offers only Reject on a test run, and says why", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({
          deviceId: DEVICE_ID,
          definitionId: DEFINITION_ID,
          definitionVersionId: null,
        }),
      });
      renderWizard();

      await captureThreePoints();

      expect(await screen.findByText("iot.calibration.review.testRun")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.review.reject" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();
      expect(screen.queryByText("iot.calibration.review.hint")).toBeNull();
    });
  });

  it("stays on the review and says so when approval fails", async () => {
    attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.approveCalibrationRun, { status: 500 });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );

    await waitFor(() => {
      expect(vi.mocked(toast)).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "iot.calibration.review.approveFailed",
          variant: "destructive",
        }),
      );
    });
    expect(screen.getByRole("button", { name: "iot.calibration.review.approve" })).toBeEnabled();
  });

  // The coefficients are on the device by the time the report fails; the
  // operator must see both facts, not a blank step.
  it("keeps the write results in view when reporting them fails", async () => {
    attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration({ deviceId: DEVICE_ID }),
    });
    server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await writeToDevice();

    expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  // Approving put the calibration in force on record; the hardware can wait for another day.
  it("finishes without writing to a device it could write to", async () => {
    const console = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration({ deviceId: DEVICE_ID }),
    });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.skip" }),
    );

    expect(await screen.findByText("iot.calibration.done.notWrittenHint")).toBeInTheDocument();
    expect(console.sent.some((command) => command.startsWith("cal_par"))).toBe(false);
  });

  // A coefficient that fails to write is reported, not hidden behind "nothing written".
  it("reports a write that broke off as not confirmed, with no way to finish as unwritten", async () => {
    const console = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    // A broken-off write is still recorded as it stands, so the session settles before the end.
    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
    });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    const { send } = console.transport;
    console.transport.send = (payload) =>
      payload.startsWith("cal_par_intercept")
        ? Promise.reject(new Error("The device stopped answering"))
        : send(payload);
    await writeToDevice();

    expect(await screen.findByText("iot.calibration.write.failed")).toBeInTheDocument();
    await waitFor(() => {
      expect(reportSpy.called).toBe(true);
    });
    expect(screen.queryByRole("button", { name: "iot.calibration.write.skip" })).toBeNull();
    expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeInTheDocument();
  });

  it("writes and reports only the blocks no later approval replaced", async () => {
    const console = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({
      deviceId: DEVICE_ID,
      blocks: {
        par: { coefficients: { slope: 0.96, intercept: -1.08 } },
        led: { coefficients: { gain: 0.8 } },
      },
      blockSupersededAt: { par: null, led: "2026-09-02T08:00:00.000Z" },
    });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, { body: applied });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    expect(await screen.findByText("iot.calibration.write.replaced")).toBeInTheDocument();
    await writeToDevice();

    await waitFor(() => {
      expect(reportSpy.body).toMatchObject({ writeResults: { par: { verified: true } } });
    });
    expect(reportSpy.body).not.toHaveProperty("writeResults.led");
    expect(console.sent.some((command) => command.startsWith("cal_par"))).toBe(true);
  });

  // The same person's second approval of a run is answered with the calibration as it stands.
  it("offers no write when the approval answers with a calibration already replaced", async () => {
    attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration({
        deviceId: DEVICE_ID,
        supersededAt: "2026-09-02T08:00:00.000Z",
        blockSupersededAt: { par: "2026-09-02T08:00:00.000Z" },
      }),
    });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );

    expect(await screen.findByText("iot.calibration.done.supersededHint")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iot.calibration.write.action" })).toBeNull();
  });

  // The coefficients are already on the device when the operator walks away
  // from the check; the write is recorded as it stands, without a verification.
  it("records the write without a check when the operator declines it", async () => {
    mountProcedure(DEFINITION_WITH_CHECK);
    const console = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
    });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await writeToDevice();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.decline" }),
    );

    expect(
      await screen.findByText("iot.calibration.write.verificationStopped"),
    ).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.verified")).toBeInTheDocument();
    await waitFor(() => {
      expect(reportSpy.called).toBe(true);
    });
    expect(reportSpy.callCount).toBe(1);
    expect(reportSpy.body).not.toHaveProperty("verification");
    expect(console.sent).not.toContain("par");
  });

  it("shows a load failure instead of an empty list of procedures", async () => {
    mountConnections();
    server.mount(contract.iot.listCalibrationDefinitions, { status: 500 });
    renderWizard();

    expect(await screen.findByText("iot.calibration.loadError")).toBeInTheDocument();
  });

  it("says when no procedure exists for the family", async () => {
    mountConnections();
    server.mount(contract.iot.listCalibrationDefinitions, { body: [] });
    renderWizard();

    expect(await screen.findByText("iot.calibration.choose.empty")).toBeInTheDocument();
  });

  describe("a procedure that declares bench instruments", () => {
    beforeEach(() => {
      Object.defineProperty(navigator, "serial", { value: {}, configurable: true });
      mockOpenSerialPort.mockReset();
      mountProcedure(AUTOMATED_DEFINITION);
    });

    afterEach(() => {
      Reflect.deleteProperty(navigator, "serial");
    });

    async function chooseProcedure() {
      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await screen.findByText("iot.calibration.connect.roleHeading");
    }

    function benchRow(index: number) {
      const bench = screen.getByRole("list", { name: "iot.calibration.connect.roleHeading" });
      return within(bench).getAllByRole("listitem")[index];
    }

    async function connectBenchRole(index: number) {
      await userEvent.click(
        within(benchRow(index)).getByRole("button", {
          name: "iot.calibration.connect.roleAction",
        }),
      );
    }

    /** The supply takes the level, then its cable is out. */
    function pullCableAt(supply: FakePort, amps: number) {
      const write = supply.transport.send;
      supply.transport.send = async (data: string) => {
        await write(data);
        if (data === KIPRIM_COMMANDS.setCurrent(amps)) {
          supply.loseWrites();
          supply.emitStatus(false);
        }
      };
    }

    it("runs a bench with a supply and a reference", async () => {
      const device = attachMiniPar([420, 150, 8.33]);
      const supply = supplyPort();
      const reference = referencePort([402.12, 142.92, 6.92]);
      mockOpenSerialPort
        .mockResolvedValueOnce(supply.transport)
        .mockResolvedValueOnce(reference.transport);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await chooseProcedure();
      await connectBenchRole(0);
      await connectBenchRole(1);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      // Every reading came off an instrument, so no operator prompt stood between the points.
      expect(createSpy.body).toMatchObject({
        payload: {
          par_sweep: [
            { stimulus: 0.8, par_raw: 420, par_ref: 402.12 },
            { stimulus: 2.4, par_raw: 150, par_ref: 142.92 },
            { stimulus: 0, par_raw: 8.33, par_ref: 6.92 },
          ],
        },
        instruments: [
          {
            role: "lamp",
            connected: true,
            model: new KiprimDcSource().model,
            identityLine: "KIPRIM,dc-source,1.0",
            acceptedByOperator: false,
          },
          {
            role: "par_ref",
            connected: true,
            model: new MicroPythonParReference().model,
            identityLine:
              "raw REPL; CTRL-B to exit | MicroPython v1.24.0 on 2024-10-25; Raspberry Pi Pico with RP2040",
            acceptedByOperator: false,
          },
        ],
      });
      expect(device.sent).toEqual([...ON_CONNECT, "par_raw", "par_raw", "par_raw"]);
      await waitFor(() => {
        expect(supply.sent).toEqual([
          KIPRIM_COMMANDS.IDENTIFY,
          KIPRIM_COMMANDS.setCurrent(0.8),
          KIPRIM_COMMANDS.setCurrent(2.4),
          KIPRIM_COMMANDS.setCurrent(0),
          KIPRIM_COMMANDS.setCurrent(0),
        ]);
      });
    });

    it("ends as stopped when the stop comes while the bench is put to rest after the last reading", async () => {
      attachMiniPar([420, 150, 8.33]);
      const supply = supplyPort();
      const resting = Promise.withResolvers<void>();
      const write = supply.transport.send;
      let zeroes = 0;
      supply.transport.send = async (data: string) => {
        await write(data);
        // The sweep's last level is zero itself; the second zero is the rest.
        if (data === KIPRIM_COMMANDS.setCurrent(0) && ++zeroes === 2) await resting.promise;
      };
      mockOpenSerialPort
        .mockResolvedValueOnce(supply.transport)
        .mockResolvedValueOnce(referencePort([402.12, 142.92, 6.92]).transport);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();
      await chooseProcedure();
      await connectBenchRole(0);
      await connectBenchRole(1);
      await pressNext();
      await waitFor(() => {
        expect(zeroes).toBe(2);
      });

      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));
      resting.resolve();

      expect(await screen.findByText("iot.calibration.capture.stopped")).toBeInTheDocument();
      expect(createSpy.called).toBe(false);
    });

    it("records the readings again as they were taken, with nothing left on the bench", async () => {
      attachMiniPar([420, 150, 8.33], SERIAL, "1.03");
      const supply = supplyPort();
      const reference = referencePort([402.12, 142.92, 6.92]);
      mockOpenSerialPort
        .mockResolvedValueOnce(supply.transport)
        .mockResolvedValueOnce(reference.transport);
      const failed = server.mount(contract.iot.createCalibrationRun, { status: 500 });
      renderWizard();
      await chooseProcedure();
      await connectBenchRole(0);
      await connectBenchRole(1);
      await pressNext();
      await screen.findByText("iot.calibration.capture.submitFailed");

      mountConnections();
      act(() => {
        supply.emitStatus(false);
        reference.emitStatus(false);
      });
      await screen.findByText("iot.calibration.rail.deviceWaiting");
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
      );

      await screen.findByRole("button", { name: "iot.calibration.review.approve" });
      expect(createSpy.params.deviceId).toBe(DEVICE_ID);
      expect(createSpy.body).toEqual(failed.body);
      expect(createSpy.body).toMatchObject({
        firmwareVersion: "1.03",
        reportedSerial: SERIAL,
        instruments: [
          { role: "lamp", connected: true, identityLine: "KIPRIM,dc-source,1.0" },
          { role: "par_ref", connected: true },
        ],
      });
    });

    // The mark is what makes the device a reference, so it only refuses the unit under test.
    it("takes a device marked as a bench reference in the reference role", async () => {
      mountProcedure(
        createCalibrationDefinition({
          id: DEFINITION_ID,
          family: "minipar",
          captureProcedure: {
            instruments: [
              { role: "dut" },
              { role: "par_ref", handshake: new MiniParReference().identityToken },
            ],
            steps: [
              {
                kind: "read",
                series: "par_sweep",
                read: [{ instrument: "par_ref", command: "par", as: "par_ref" }],
              },
            ],
          },
        }),
      );
      attachMiniPar([420, 150, 8.33], SERIAL);
      const benchReferenceAt = "2026-12-01T00:00:00.000Z";
      server.mount(contract.iot.getIotDevice, {
        body: ({ params }: SpyCall) =>
          params.deviceId === DEVICE_ID
            ? createIotDeviceDetail({ id: DEVICE_ID, serialNumber: SERIAL })
            : createIotDeviceDetail({ serialNumber: REFERENCE_MAC, benchReferenceAt }),
      });
      mockOpenSerialPort.mockResolvedValueOnce(miniParReferencePort("Par_REF").transport);
      renderWizard();

      await chooseProcedure();
      await connectBenchRole(0);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      expect(screen.queryByText(/errors\.reason\.BENCH_REFERENCE/)).toBeNull();
    });

    // Walking away is the path an operator takes most often, and the one that would
    // leave a lamp driving current with no page left to turn it off.
    it("rests the bench and closes its ports when the operator leaves", async () => {
      attachMiniPar([420]);
      const supply = supplyPort();
      mockOpenSerialPort.mockResolvedValueOnce(supply.transport);
      // The close unmounts the wizard, and with it the device's connection hook, so what
      // the rig had not written by then it never writes.
      let lastWriteWhenClosed: string | undefined;
      const onClose = renderWizard(
        vi.fn(() => {
          lastWriteWhenClosed = supply.sent.at(-1);
        }),
      );

      await chooseProcedure();
      await connectBenchRole(0);
      await waitFor(() => {
        expect(
          within(benchRow(0)).getByText("iot.calibration.connect.roleConnected"),
        ).toBeInTheDocument();
      });

      // Back to the picker, then out: the ports were opened and must not stay open.
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.back" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.cta.cancel" }),
      );

      await waitFor(() => {
        expect(onClose).toHaveBeenCalled();
      });
      expect(lastWriteWhenClosed).toBe(KIPRIM_COMMANDS.setCurrent(0));
      expect(supply.transport.isConnected()).toBe(false);
    });

    // Nothing connected for one version's rig may read into a run of another.
    it("drops the rig it connected when the unit's firmware switches to another version", async () => {
      attachMiniPar([420, 150, 8.33], undefined, "1.06");
      const supply = supplyPort();
      const reference = referencePort([402.12, 142.92, 6.92]);
      mockOpenSerialPort
        .mockResolvedValueOnce(supply.transport)
        .mockResolvedValueOnce(reference.transport);
      server.mount(contract.iot.getCalibrationVersionForFirmware, {
        body: (call: SpyCall) =>
          call.query.firmware === "1.05"
            ? releasedAs(DEFINITION, 1)
            : releasedAs(AUTOMATED_DEFINITION, 2),
      });
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      // A new element each time, or React keeps the first render and never reads the new unit.
      const wizard = () => (
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          onClose={vi.fn()}
        />
      );
      const { rerender } = render(wizard());

      await chooseProcedure();
      expect(screen.getByText("iot.calibration.connect.runsVersion:2")).toBeInTheDocument();
      await connectBenchRole(0);
      await connectBenchRole(1);
      await waitFor(() => {
        expect(
          within(benchRow(1)).getByText("iot.calibration.connect.roleConnected"),
        ).toBeInTheDocument();
      });

      // Another unit on the port, on firmware only version 1 holds.
      const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
      rerender(wizard());

      expect(await screen.findByText("iot.calibration.connect.runsVersion:1")).toBeInTheDocument();
      await waitFor(() => {
        expect(supply.transport.isConnected()).toBe(false);
      });
      expect(reference.transport.isConnected()).toBe(false);
      expect(screen.queryByText("iot.calibration.connect.roleHeading")).toBeNull();

      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(createSpy.body).toMatchObject({
        definitionVersion: 1,
        firmwareVersion: "1.05",
        payload: {
          par_sweep: [
            { stimulus: "bright", par_raw: 420, par_ref: 402.12 },
            { stimulus: "medium", par_raw: 150, par_ref: 142.92 },
            { stimulus: "dim", par_raw: 8.33, par_ref: 6.92 },
          ],
        },
      });
      expect(device.sent).toEqual([...ON_CONNECT, "par_raw", "par_raw", "par_raw"]);
    });

    it("returns the rig to rest when the run aborts", async () => {
      attachMiniPar([420, 150, 8.33]);
      const supply = supplyPort();
      // One reading short: the second point cannot be read and the sweep stops there.
      const reference = referencePort([402.12]);
      mockOpenSerialPort
        .mockResolvedValueOnce(supply.transport)
        .mockResolvedValueOnce(reference.transport);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun(),
      });
      renderWizard();

      await chooseProcedure();
      await connectBenchRole(0);
      await connectBenchRole(1);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(await screen.findByText("iot.calibration.capture.aborted")).toBeInTheDocument();
      expect(createSpy.called).toBe(false);
      expect(supply.sent).toContain(KIPRIM_COMMANDS.setCurrent(2.4));
      await waitFor(() => {
        expect(supply.sent.at(-1)).toBe(KIPRIM_COMMANDS.setCurrent(0));
      });
    });

    // A supply holds its last current whatever happens to its cable.
    it("says at the end of the run, and on leaving, that a lamp whose cable was pulled may still be on", async () => {
      attachMiniPar([420, 150, 8.33]);
      const supply = supplyPort();
      const reference = referencePort([402.12, 142.92, 6.92]);
      mockOpenSerialPort
        .mockResolvedValueOnce(supply.transport)
        .mockResolvedValueOnce(reference.transport);
      pullCableAt(supply, 2.4);
      renderWizard();

      await chooseProcedure();
      await connectBenchRole(0);
      await connectBenchRole(1);
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      const portError = `${new KiprimDcSource().model}: The device has been lost.`;
      expect(await screen.findByText("iot.calibration.capture.aborted")).toBeVisible();
      expect(screen.getByText("iot.calibration.capture.mayStillBeOn")).toBeVisible();
      expect(screen.getByText(portError)).toBeVisible();

      // Nothing on the page is left to say it once the wizard is closed.
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.cancel" }));

      await waitFor(() => {
        expect(vi.mocked(toast)).toHaveBeenCalledWith(
          expect.objectContaining({ title: "iot.calibration.capture.restFailed" }),
        );
      });
    });

    describe("whose lamp lost its cable at the last level, so the run still completes", () => {
      async function measureAndLoseTheLamp() {
        mountProcedure(
          createCalibrationDefinition({
            ...AUTOMATED_DEFINITION,
            captureProcedure: {
              ...AUTOMATED_DEFINITION.captureProcedure,
              steps: [
                {
                  kind: "sweep",
                  series: "par_sweep",
                  stimulus: { instrument: "lamp", set: "current_a", values: [0.8, 2.4] },
                  read: [
                    { instrument: "dut", command: "par_raw", as: "par_raw" },
                    { instrument: "par_ref", command: "par", as: "par_ref" },
                  ],
                },
              ],
            },
          }),
        );
        const supply = supplyPort();
        pullCableAt(supply, 2.4);
        mockOpenSerialPort
          .mockResolvedValueOnce(supply.transport)
          .mockResolvedValueOnce(referencePort([142.92, 402.12]).transport);

        await chooseProcedure();
        await connectBenchRole(0);
        await connectBenchRole(1);
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      }

      it("names the lamp at the review, and once the run is rejected", async () => {
        attachMiniPar([150, 420]);
        server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
        });
        server.mount(contract.iot.rejectCalibrationRun, {
          body: createCalibrationRun({ status: "rejected" }),
        });
        renderWizard();

        await measureAndLoseTheLamp();
        const reject = await screen.findByRole("button", { name: "iot.calibration.review.reject" });
        expect(screen.getByText("iot.calibration.capture.mayStillBeOn")).toBeVisible();

        await userEvent.click(reject);

        expect(await screen.findByText("iot.calibration.done.rejectedHint")).toBeVisible();
        expect(screen.getByText("iot.calibration.capture.mayStillBeOn")).toBeVisible();
      });

      it("names the lamp in a sitting until it is connected again", async () => {
        const unit = createIotDevice({ deviceType: "minipar", serialNumber: "A4:CF:12:AA:93:B0" });
        attachMiniPar([150, 420], "a4cf12aa93b0");
        server.mount(contract.iot.listIotDevices, { body: [unit] });
        server.mount(contract.iot.lookupIotDevice, { body: { device: unit } });
        server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: unit.id, definitionId: DEFINITION_ID }),
        });
        render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);

        await measureAndLoseTheLamp();
        expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeVisible();
        expect(screen.getByText("iot.calibration.capture.mayStillBeOn")).toBeVisible();

        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );
        await screen.findByText("iot.calibration.connect.roleHeading");
        expect(screen.getByText("iot.calibration.capture.mayStillBeOn")).toBeVisible();

        mockOpenSerialPort.mockResolvedValueOnce(supplyPort().transport);
        await connectBenchRole(0);

        await waitFor(() => {
          expect(screen.queryByText("iot.calibration.capture.mayStillBeOn")).toBeNull();
        });
      });
    });

    // A lab's own supply: the bench knows it only from its declaration, and drives it from there.
    describe("with a lamp a lab declared", () => {
      const LAMP_DECLARATION = createBenchInstrumentDeclaration();
      const LAMP = LAMP_DECLARATION.latestRevision;
      const DECLARED_DEFINITION = createCalibrationDefinition({
        id: DEFINITION_ID,
        family: "minipar",
        captureProcedure: {
          ...AUTOMATED_DEFINITION.captureProcedure,
          instruments: [
            { role: "dut" },
            { role: "lamp", handshake: "DP832" },
            { role: "par_ref", handshake: new MicroPythonParReference().identityToken },
          ],
        },
      });

      /** The same lamp with the reference typed in, so the run waits on the operator. */
      const DECLARED_WITH_PROMPT = createCalibrationDefinition({
        id: DEFINITION_ID,
        family: "minipar",
        captureProcedure: {
          instruments: [{ role: "dut" }, { role: "lamp", handshake: "DP832" }],
          steps: [
            {
              kind: "sweep",
              series: "par_sweep",
              stimulus: { instrument: "lamp", set: "current_a", values: SWEEP_CURRENTS },
              read: [
                { instrument: "dut", command: "par_raw", as: "par_raw" },
                { operator: "Enter the reference meter reading", as: "par_ref", type: "number" },
              ],
            },
          ],
        },
      });

      /** The lamp role names revision 4 of the declaration, under the handshake its author gave it. */
      function definitionNamingRevision(handshake: string) {
        return createCalibrationDefinition({
          ...DECLARED_DEFINITION,
          captureProcedure: {
            ...DECLARED_DEFINITION.captureProcedure,
            instruments: [
              { role: "dut" },
              { role: "lamp", handshake, declaration: { id: LAMP_DECLARATION.id, revision: 4 } },
              { role: "par_ref", handshake: new MicroPythonParReference().identityToken },
            ],
          },
        });
      }

      function mountDeclarations(declaration = LAMP_DECLARATION) {
        server.mount(contract.iot.listMyBenchInstrumentDeclarations, { body: [declaration] });
      }

      async function connectDeclaredBench() {
        await chooseProcedure();
        await connectBenchRole(0);
        await waitFor(() => {
          expect(within(benchRow(0)).getByText(LAMP.name)).toBeInTheDocument();
        });
        await connectBenchRole(1);
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
      }

      it("goes by its declared name in the session rail, never by the model the bench gives it", async () => {
        mountProcedure(DECLARED_DEFINITION);
        mountDeclarations();
        attachMiniPar([420, 150, 8.33]);
        mockOpenSerialPort
          .mockResolvedValueOnce(declaredPort(LAMP).transport)
          .mockResolvedValueOnce(referencePort([402.12, 142.92, 6.92]).transport);
        renderWizard();

        await connectDeclaredBench();

        const rail = screen.getByRole("complementary", { name: "iot.calibration.rail.title" });
        expect(within(rail).getByText(LAMP.name)).toBeInTheDocument();
        expect(within(rail).getByText(new MicroPythonParReference().model)).toBeInTheDocument();
        expect(screen.queryByText(/declared:/)).toBeNull();
      });

      it("sends the lamp's setpoints and safe command to its own port only", async () => {
        mountProcedure(DECLARED_DEFINITION);
        mountDeclarations();
        const device = attachMiniPar([420, 150, 8.33]);
        const lamp = declaredPort(LAMP);
        const reference = referencePort([402.12, 142.92, 6.92]);
        mockOpenSerialPort
          .mockResolvedValueOnce(lamp.transport)
          .mockResolvedValueOnce(reference.transport);
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
        });
        renderWizard();

        await connectDeclaredBench();
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await screen.findByRole("button", { name: "iot.calibration.review.approve" });

        expect(createSpy.body).toMatchObject({
          payload: {
            par_sweep: [
              { stimulus: 0.8, par_raw: 420, par_ref: 402.12 },
              { stimulus: 2.4, par_raw: 150, par_ref: 142.92 },
              { stimulus: 0, par_raw: 8.33, par_ref: 6.92 },
            ],
          },
        });
        await waitFor(() => {
          expect(lamp.openings.at(-1)?.sent).toEqual([
            "\r\n*IDN?\r\n",
            "CURR 0.800\r\n",
            "CURR 2.400\r\n",
            "CURR 0.000\r\n",
            "OUTP OFF\r\n",
          ]);
        });
        expect(lamp.openings.at(-1)?.settings.baudRate).toBe(LAMP.baudRate);
        const lampCommands = ["\r\n*IDN?\r\n", "CURR", "OUTP OFF"];
        const strays = [...reference.sent, ...device.sent].filter((payload) =>
          lampCommands.some((command) => payload.startsWith(command)),
        );
        expect(strays).toEqual([]);
      });

      it("stops the run at a value outside the declared limits, naming the limit, before sending it", async () => {
        mountProcedure(DECLARED_DEFINITION);
        const narrow = createBenchInstrumentDeclaration({
          id: LAMP_DECLARATION.id,
          latestRevision: {
            ...LAMP,
            setpoints: [{ ...LAMP.setpoints[0], max: 2 }],
          },
        });
        mountDeclarations(narrow);
        attachMiniPar([420, 150, 8.33]);
        const lamp = declaredPort(LAMP);
        mockOpenSerialPort
          .mockResolvedValueOnce(lamp.transport)
          .mockResolvedValueOnce(referencePort([402.12, 142.92, 6.92]).transport);
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun(),
        });
        renderWizard();

        await connectDeclaredBench();
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

        expect(await screen.findByText("iot.calibration.capture.aborted")).toBeInTheDocument();
        expect(
          screen.getByText(/Setpoint current_a must be between 0 and 2 A/),
        ).toBeInTheDocument();
        expect(createSpy.called).toBe(false);
        await waitFor(() => {
          expect(lamp.openings.at(-1)?.sent).toEqual([
            "\r\n*IDN?\r\n",
            "CURR 0.800\r\n",
            "OUTP OFF\r\n",
          ]);
        });
      });

      it("goes by its declared name when it does not answer to the name its author typed for the role", async () => {
        mountProcedure(definitionNamingRevision("Bench 2 lamp"));
        mountDeclarations();
        server.mount(contract.iot.getCalibrationRigDeclaration, {
          body: { ...LAMP, revision: 4, organizationId: LAMP_DECLARATION.organizationId },
        });
        attachMiniPar([420, 150, 8.33]);
        mockOpenSerialPort.mockResolvedValueOnce(declaredPort(LAMP).transport);
        renderWizard();

        await chooseProcedure();
        await connectBenchRole(0);

        expect(
          await within(benchRow(0)).findByText(
            `iot.calibration.connect.roleOtherName:${LAMP.name}:Bench 2 lamp`,
          ),
        ).toBeInTheDocument();
        expect(screen.queryByText(/declared:/)).toBeNull();
      });

      // Another organization's bench: nothing of the lab's is listed for the operator, and the
      // calibration hands over the revision its author chose, which the run records.
      it("runs the revision the calibration names on a bench outside the declaring lab, and records it", async () => {
        mountProcedure(definitionNamingRevision("DP832"));
        server.mount(contract.iot.listMyBenchInstrumentDeclarations, { body: [] });
        const named = server.mount(contract.iot.getCalibrationRigDeclaration, {
          body: {
            ...LAMP,
            revision: 4,
            organizationId: LAMP_DECLARATION.organizationId,
            organizationName: "Wageningen Plant Lab",
          },
        });
        const device = attachMiniPar([420, 150, 8.33]);
        const lamp = declaredPort(LAMP);
        const reference = referencePort([402.12, 142.92, 6.92]);
        mockOpenSerialPort
          .mockResolvedValueOnce(lamp.transport)
          .mockResolvedValueOnce(reference.transport);
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
        });
        renderWizard();

        await connectDeclaredBench();
        expect(named.calls[0].params).toMatchObject({ revision: "4" });
        expect(within(benchRow(0)).getByText("Wageningen Plant Lab")).toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await screen.findByRole("button", { name: "iot.calibration.review.approve" });

        expect(createSpy.body).toMatchObject({
          instruments: [
            {
              role: "lamp",
              connected: true,
              model: `declared:${LAMP_DECLARATION.id}`,
              declaration: { id: LAMP_DECLARATION.id, revision: 4 },
            },
            { role: "par_ref", connected: true },
          ],
        });
        await waitFor(() => {
          expect(lamp.openings.at(-1)?.sent).toEqual([
            "\r\n*IDN?\r\n",
            "CURR 0.800\r\n",
            "CURR 2.400\r\n",
            "CURR 0.000\r\n",
            "OUTP OFF\r\n",
          ]);
        });
        const strays = [...reference.sent, ...device.sent].filter((payload) =>
          ["\r\n*IDN?\r\n", "CURR", "OUTP OFF"].some((command) => payload.startsWith(command)),
        );
        expect(strays).toEqual([]);
      });

      it("sends the safe command when the operator stops the run", async () => {
        mountProcedure(DECLARED_WITH_PROMPT);
        mountDeclarations();
        attachMiniPar([420, 150, 8.33]);
        const lamp = declaredPort(LAMP);
        mockOpenSerialPort.mockResolvedValueOnce(lamp.transport);
        renderWizard();

        await chooseProcedure();
        await connectBenchRole(0);
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await screen.findByRole("textbox");
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));

        expect(await screen.findByText("iot.calibration.capture.stopped")).toBeInTheDocument();
        await waitFor(() => {
          expect(lamp.openings.at(-1)?.sent).toEqual([
            "\r\n*IDN?\r\n",
            "CURR 0.800\r\n",
            "OUTP OFF\r\n",
          ]);
        });
      });
    });

    it("holds the run back when a bench port answers as another instrument, and says what answered", async () => {
      attachMiniPar([420]);
      mockOpenSerialPort.mockResolvedValue(referencePort([402.12]).transport);
      renderWizard();

      await chooseProcedure();
      await connectBenchRole(0);

      expect(await screen.findByText("iot.calibration.connect.roleMismatch")).toBeInTheDocument();
      expect(within(benchRow(0)).getByText(/raw REPL/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });
  });

  // A script that produces nothing must still leave the operator a way on.
  it("offers another pass or the exit when the script produced nothing", async () => {
    attachMiniPar([420, 150, 8.33, 420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({
        deviceId: DEVICE_ID,
        definitionId: DEFINITION_ID,
        status: "compute_failed",
        blocks: null,
        errorMessage: "No block produced coefficients",
      }),
    });
    const onClose = renderWizard();

    await captureThreePoints();

    expect(await screen.findByText("iot.calibration.review.computeFailed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();

    // Another pass starts the bench over without reconnecting anything.
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.retry" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.decline" }),
    );
    expect(await screen.findByText("iot.calibration.capture.aborted")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.cancel" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  // Leaving the page is the only other way out of a running bench, and it leaves a lamp
  // driving current with nothing able to turn it off.
  describe("stopping a run that is under way", () => {
    it("stops on the operator's word, reads nothing further and keeps the session open", async () => {
      const device = attachMiniPar([420, 150, 8.33]);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun(),
      });
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await screen.findByText("iot.calibration.connect.connected");
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      // The first point is set up and waiting on the operator, who walks away from it.
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));

      expect(await screen.findByText("iot.calibration.capture.stopped")).toBeInTheDocument();
      expect(createSpy.called).toBe(false);
      // Stopping is not declining a step: the device was never read, and the prompt is gone.
      expect(device.sent).toEqual(ON_CONNECT);
      expect(screen.queryByRole("button", { name: "iot.calibration.prompt.continue" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "iot.calibration.capture.retry" }),
      ).toBeInTheDocument();
    });

    // The gain the unit set on panel 9 is all a SPAD run stopped between panels leaves behind.
    it("records no run when a MultispeQ SPAD capture is stopped between the cards' panels", async () => {
      server.mount(contract.iot.listCalibrationDefinitions, {
        body: [createCalibrationDefinitionSummary({ id: DEFINITION_ID, family: "multispeq" })],
      });
      mountProcedure(SPAD_DEFINITION);
      const unit = attachMultispeq();
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun(),
      });
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="multispeq"
          serialNumber="0A:1B:2C:3D:4E:5F"
          onClose={vi.fn()}
        />,
      );

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await screen.findByText("iot.calibration.connect.connected");
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
      );

      // Panel 2 waits on the operator, who stops instead of clamping it.
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));

      expect(await screen.findByText("iot.calibration.capture.stopped")).toBeInTheDocument();
      expect(createSpy.called).toBe(false);
      expect(unit.sent).toHaveLength(1);
      expect(unit.sent[0]).toContain('"auto_blank"');
    });
  });

  // The bench had already been walked end to end; re-running the whole sweep to fix a
  // failed POST is the one thing an operator must never be asked to do.
  it("retries only the submission when recording a finished capture fails", async () => {
    const device = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, { status: 500 });
    renderWizard();

    await captureThreePoints();

    expect(await screen.findByText("iot.calibration.capture.submitFailed")).toBeInTheDocument();
    expect(device.sent).toEqual([...ON_CONNECT, "par_raw", "par_raw", "par_raw"]);

    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    await userEvent.click(
      screen.getByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
    );

    await screen.findByRole("button", { name: "iot.calibration.review.approve" });
    // The same three readings, off the same three reads: the bench was not run again.
    expect(device.sent).toEqual([...ON_CONNECT, "par_raw", "par_raw", "par_raw"]);
    expect(createSpy.body).toMatchObject({
      payload: { par_sweep: [{ par_raw: 420 }, { par_raw: 150 }, { par_raw: 8.33 }] },
    });
    // Readings typed in by hand came off no bench instrument.
    expect(createSpy.body).not.toHaveProperty("instruments");
  });

  // Coefficients go to whatever is on the port. Two units of a family on one bench is
  // ordinary, and approving for one while writing to the other is silent and permanent.
  describe("the unit on the port against the device on the page", () => {
    it("will not start a run on a unit registered as another device", async () => {
      attachMiniPar([420], "A4:CF:12:AA:93:B1");
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(await screen.findByText("iot.calibration.connect.wrongUnit")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });

    it("refuses another unit plugged in for one pulled during its capture", async () => {
      const wizard = () => (
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          onClose={vi.fn()}
        />
      );
      attachMiniPar([420], "a4cf12aa93b0");
      const { rerender } = render(wizard());
      await userEvent.click(await screen.findByRole("radio"));
      await pressNext();
      await pressNext();
      await screen.findByRole("button", { name: "iot.calibration.capture.stop" });
      mountConnections();
      rerender(wizard());
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));
      await screen.findByRole("button", { name: "iot.calibration.write.reconnect" });

      attachMiniPar([420], "A4:CF:12:AA:93:B1");
      rerender(wizard());

      expect(await screen.findByText("iot.calibration.connect.wrongUnit")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });

    // A MAC is printed with separators or without, in either case; the record and the
    // firmware need not agree on that to be the same unit.
    it("records the serial the unit announced when it is this device", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await captureThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(createSpy.body).toMatchObject({ reportedSerial: "a4cf12aa93b0" });
    });

    it("leaves the serial out for a unit that reports none", async () => {
      attachMiniPar([420, 150, 8.33]);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await captureThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(createSpy.body).not.toHaveProperty("reportedSerial");
    });

    it("prepares nothing on the device's own page: no release, no group, no flash", async () => {
      switchedOn.families = ["ambit", "minipar"];
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0", "1.3.0");
      const releases = server.mount(contract.iot.listIotFirmwareReleases, {
        body: { releases: [createFirmwareRelease({ version: "v1.4.0" })] },
      });
      const groups = server.mount(contract.iot.listIotDeviceGroups, { body: [] });
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await screen.findByText("iot.calibration.connect.connected");

      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      expect(screen.queryByText("iot.calibration.sitting.prepare.flashTitle")).toBeNull();
      expect(
        screen.queryByRole("combobox", { name: "iot.calibration.sitting.prepare.groupLabel" }),
      ).toBeNull();
      expect(releases.called).toBe(false);
      expect(groups.called).toBe(false);
    });
    // The registered serial is not an address, so the MAC is held against nothing.
    it("runs a MiniPAR registered under a typed serial with the unchecked warning, sending its MAC", async () => {
      await connectMiniPar([420, 150, 8.33], "A4:CF:12:6B:3E:01");
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber="MP-07"
          onClose={vi.fn()}
        />,
      );

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(
        await screen.findByText("iot.calibration.connect.uncomparableUnit"),
      ).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.connect.wrongUnit")).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(createSpy.body).toMatchObject({ reportedSerial: "A4:CF:12:6B:3E:01" });
    });

    // A device's own tab calibrates that one device, which is no sitting.
    it("names no sitting for a run on the device's own page", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await captureThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(createSpy.body).not.toHaveProperty("sittingId");
    });
  });

  describe("the device's record", () => {
    it("refuses a device marked as a bench reference before anything is measured, until the mark is gone", async () => {
      const console = attachMiniPar([420, 150, 8.33], SERIAL);
      mountDeviceDetail({ serialNumber: SERIAL, benchReferenceAt: "2026-12-01T00:00:00.000Z" });
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(
        await screen.findByText(`errors.reason.BENCH_REFERENCE:${SERIAL}`),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "iot.devices.flashUnit.openDevice" }),
      ).toHaveAttribute("href", `/en-US/platform/devices/${DEVICE_ID}`);
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      expect(console.sent.filter((line) => line.startsWith("par"))).toEqual([]);

      // The mark is removed in the tab the link opened.
      mountDeviceDetail({ serialNumber: SERIAL });
      act(() => {
        window.dispatchEvent(new Event("visibilitychange"));
      });

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      expect(screen.queryByText(`errors.reason.BENCH_REFERENCE:${SERIAL}`)).toBeNull();
    });
  });

  describe("a refusal from the platform", () => {
    const serials = { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" };
    const unitMismatchSentence = "errors.reason.UNIT_MISMATCH:A4:CF:12:AA:93:B0:a4cf12aa93b1";

    function refusal(code: string, message: string, details?: unknown) {
      return { defined: false, code: "BAD_REQUEST", status: 400, message, data: { code, details } };
    }

    // The platform stays the guard; its refusal reads as the sentence written for its code.
    it("says why the platform refused an approval", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 400,
        body: refusal("TEST_RUN_NOT_APPROVABLE", "Test run", {}),
      });
      renderWizard();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );

      await vi.waitFor(() => {
        expect(toast).toHaveBeenCalledTimes(1);
      });
      const [shown] = vi.mocked(toast).mock.calls[0];
      render(<>{shown.description}</>);
      expect(screen.getByText("errors.reason.TEST_RUN_NOT_APPROVABLE")).not.toHaveClass(
        "font-mono",
      );
    });

    it("names both serials when recording a run is refused for another unit", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 400,
        body: refusal("UNIT_MISMATCH", "Wrong unit", serials),
      });
      renderWizard();

      await captureThreePoints();

      expect(await screen.findByText(unitMismatchSentence)).not.toHaveClass("font-mono");
      expect(screen.queryByText("Wrong unit")).not.toBeInTheDocument();
    });

    it("says the device is a bench reference when recording a run is refused for it", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 409,
        body: {
          defined: false,
          code: "CONFLICT",
          status: 409,
          message: "Marked as a bench reference",
          data: { code: "BENCH_REFERENCE", details: { deviceSerial: "A4:CF:12:AA:93:B0" } },
        },
      });
      renderWizard();

      await captureThreePoints();

      expect(
        await screen.findByText("errors.reason.BENCH_REFERENCE:A4:CF:12:AA:93:B0"),
      ).not.toHaveClass("font-mono");
      expect(screen.queryByText("Marked as a bench reference")).not.toBeInTheDocument();
    });

    it("names both serials when reporting a write is refused for another unit", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 201,
        body: createDeviceCalibration({ deviceId: DEVICE_ID }),
      });
      server.mount(contract.iot.reportDeviceCalibrationWrite, {
        status: 400,
        body: refusal("UNIT_MISMATCH", "Wrong unit", serials),
      });
      renderWizard();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
      await writeToDevice();

      expect(await screen.findByText(unitMismatchSentence)).toBeInTheDocument();
    });

    it("says when reporting a write is refused because a later approval replaced it", async () => {
      const supersededAt = "2026-09-02T08:00:00.000Z";
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 201,
        body: createDeviceCalibration({ deviceId: DEVICE_ID }),
      });
      server.mount(contract.iot.reportDeviceCalibrationWrite, {
        status: 409,
        body: {
          ...refusal("CALIBRATION_SUPERSEDED", "Superseded", { supersededAt }),
          code: "CONFLICT",
          status: 409,
        },
      });
      renderWizard();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
      await writeToDevice();

      expect(
        await screen.findByText(
          `errors.reason.CALIBRATION_SUPERSEDED:${new Date(supersededAt).toLocaleString("en-US")}`,
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "iot.calibration.write.retryReport" }),
      ).not.toBeInTheDocument();
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.write.finishUnrecorded" }),
      );
      expect(
        await screen.findByText("iot.calibration.write.replacedSince:1:par"),
      ).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.write.reportFailed")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.done.notRecordedHint")).toBeNull();
    });

    it("does not say that a refused report's write is on the unit when it sent nothing", async () => {
      const console = attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 201,
        body: createDeviceCalibration({ deviceId: DEVICE_ID }),
      });
      server.mount(contract.iot.reportDeviceCalibrationWrite, {
        status: 409,
        body: {
          ...refusal("CALIBRATION_SUPERSEDED", "Superseded", { supersededAt: REPLACED_AT }),
          code: "CONFLICT",
          status: 409,
        },
      });
      renderWizard();
      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
      refuseCommands(console).push("get_cal_par");
      await writeToDevice();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.finishUnrecorded" }),
      );

      expect(await screen.findByText("iot.calibration.done.supersededHint")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.done.notRecordedHint")).toBeNull();
    });

    it("says nothing was written, and that the attempt is not on record, when it sent nothing", async () => {
      const console = attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 201,
        body: createDeviceCalibration({ deviceId: DEVICE_ID }),
      });
      server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
      renderWizard();
      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
      refuseCommands(console).push("get_cal_par");
      await writeToDevice();

      expect(
        await screen.findByText("iot.calibration.write.attemptUnrecorded"),
      ).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.reportFailed")).toBeNull();
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.write.finishUnrecorded" }),
      );

      expect(await screen.findByText("iot.calibration.done.notWrittenHint")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.done.notRecordedHint")).toBeNull();
    });

    it("says nothing was written when a write that sent nothing is on record", async () => {
      const console = attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
      server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
      server.mount(contract.iot.reportDeviceCalibrationWrite, { body: applied });
      renderWizard();
      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
      refuseCommands(console).push("get_cal_par");
      await writeToDevice();
      await screen.findByRole("button", { name: "iot.calibration.write.again" });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));

      expect(await screen.findByText("iot.calibration.done.notWrittenHint")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.done.unconfirmedHint")).toBeNull();
    });

    it("does not offer refused readings again", async () => {
      attachMiniPar([420, 150, 8.33]);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 400,
        body: refusal("UNIT_MISMATCH", "Wrong unit", serials),
      });
      renderWizard();

      await captureThreePoints();
      await screen.findByText(unitMismatchSentence);

      expect(
        screen.queryByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
      ).toBeNull();
      expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
      expect(createSpy.callCount).toBe(1);
    });

    it("offers readings again that never reached the server", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.use(
        http.post(`${API_URL}/api/v1/devices/:deviceId/calibration-runs`, () =>
          HttpResponse.error(),
        ),
      );
      renderWizard();

      await captureThreePoints();
      await screen.findByText("iot.calibration.capture.submitFailed");

      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
      );

      await screen.findByRole("button", { name: "iot.calibration.review.approve" });
      expect(createSpy.callCount).toBe(1);
    });

    it("shows another error's message as it is", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 400,
        body: refusal("BAD_REQUEST", "The payload misses a series"),
      });
      renderWizard();

      await captureThreePoints();

      expect(await screen.findByText("The payload misses a series")).toHaveClass("font-mono");
    });

    it("names each failed check when approval is refused by the output schema", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 400,
        body: refusal("OUTPUT_SCHEMA_FAILED", "Run blocks fail the output schema", {
          checks: [
            {
              code: "COEFFICIENT_ABOVE_MAX",
              values: { coefficient: "par.slope", value: 24.5, max: 10 },
            },
          ],
        }),
      });
      renderWizard();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );

      await waitFor(() => {
        expect(vi.mocked(toast)).toHaveBeenCalledWith({
          title: "errors.reason.OUTPUT_SCHEMA_FAILED",
          description: "errors.reason.COEFFICIENT_ABOVE_MAX:par.slope:24.5:10",
          variant: "destructive",
        });
      });
      expect(screen.getByRole("button", { name: "iot.calibration.review.approve" })).toBeEnabled();
    });

    it("shows the message when a unit refusal arrives without both serials", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 400,
        body: refusal("UNIT_MISMATCH", "Wrong unit"),
      });
      renderWizard();

      await captureThreePoints();

      expect(await screen.findByText("Wrong unit")).toBeInTheDocument();
    });
  });

  // The coefficients are on the hardware by the time the report can fail. Writing again to
  // fix a failure that never involved the device would put them there twice.
  it("records a write again without writing to the device again", async () => {
    const device = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await writeToDevice();

    expect(await screen.findByText("iot.calibration.write.reportFailed")).toBeInTheDocument();
    const afterWrite = [...device.sent];

    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
    });
    await userEvent.click(
      screen.getByRole("button", { name: "iot.calibration.write.retryReport" }),
    );

    await waitFor(() => {
      expect(reportSpy.called).toBe(true);
    });
    expect(device.sent).toEqual(afterWrite);
    expect(reportSpy.params.calibrationId).toBe(applied.id);
  });

  // Once the browser knows it is offline, a call held until the network is back says nothing.
  describe("with the computer offline", () => {
    afterEach(() => {
      onlineManager.setOnline(true);
    });

    it("offers to record the readings again", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, { status: 500 });
      renderWizard();
      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await screen.findByText("iot.calibration.connect.connected");
      await pressNext();
      onlineManager.setOnline(false);
      await answerThreePoints();

      expect(
        await screen.findByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
      ).toBeEnabled();
    });

    it("offers to record a write again, or to finish without its record", async () => {
      attachMiniPar([420, 150, 8.33]);
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      server.mount(contract.iot.approveCalibrationRun, {
        status: 201,
        body: createDeviceCalibration({ deviceId: DEVICE_ID }),
      });
      server.mount(contract.iot.getRunDeviceCalibration, { status: 500 });
      server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
      renderWizard();
      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
      await screen.findByRole("button", { name: "iot.calibration.write.action" });
      onlineManager.setOnline(false);
      await writeToDevice();

      expect(
        await screen.findByRole("button", { name: "iot.calibration.write.retryReport" }),
      ).toBeEnabled();
      expect(
        screen.getByRole("button", { name: "iot.calibration.write.finishUnrecorded" }),
      ).toBeEnabled();
    });
  });

  it("keeps the session open while a retried report is pending, and shows its failure", async () => {
    const device = attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration({ deviceId: DEVICE_ID }),
    });
    server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await writeToDevice();
    expect(await screen.findByText("iot.calibration.write.reportFailed")).toBeInTheDocument();
    const afterWrite = [...device.sent];

    let release: () => void = () => undefined;
    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      status: 500,
      unblock: new Promise<void>((resolve) => {
        release = resolve;
      }),
    });
    await userEvent.click(
      screen.getByRole("button", { name: "iot.calibration.write.retryReport" }),
    );

    await waitFor(() => {
      expect(reportSpy.called).toBe(true);
    });
    expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeDisabled();

    release();

    expect(await screen.findByText("iot.calibration.write.reportFailed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.calibration.write.retryReport" })).toBeEnabled();
    expect(device.sent).toEqual(afterWrite);
  });

  // The check runs whether or not the write's own report landed, so the retry carries both.
  it("retries a failed report of a checked write under the write's own id, with the check", async () => {
    mountProcedure(DEFINITION_WITH_CHECK);
    attachMiniPar([420, 150, 8.33]);
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
    server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
    const failedSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
    renderWizard();

    await captureThreePoints();
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
    );
    await writeToDevice();
    expect(await screen.findByText("iot.calibration.write.reportFailed")).toBeInTheDocument();

    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
    );
    await userEvent.type(await screen.findByRole("textbox"), "398.5");
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
    );

    const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.retryReport" }),
    );
    await waitFor(() => {
      expect(reportSpy.called).toBe(true);
    });

    expect(failedSpy.callCount).toBe(1);
    const { writeId } = writeIdOf.parse(failedSpy.body);
    expect(reportSpy.callCount).toBe(1);
    const { exchanges } = exchangesOf.parse(reportSpy.body);
    expect(exchanges.par.map(({ command }) => command)).toContain("get_cal_par");
    expect(exchanges).toEqual(exchangesOf.parse(failedSpy.body).exchanges);
    expect(reportSpy.body).toMatchObject({
      writeId,
      writeResults: { par: { verified: true } },
      verification: { par_check: [{ par: 398.1, par_ref: 398.5 }] },
    });
  });

  // Each restart spends the reboot's real quiet window, so these take a few seconds.
  describe("an Ambit's stored configuration", () => {
    async function attachAmbit(options: AmbitConsoleOptions = {}) {
      const console = ambitConsole(options);
      const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 2_000 });
      await driver.initialize(console.transport);
      mountConnections({
        connections: [
          {
            id: "conn-1",
            label: "Ambit",
            family: "ambit",
            identity: { family: "ambit", raw: { helloReply: "NEW Ambit 01 Ready" } },
            driver,
          },
        ],
      });
      return console;
    }

    function renderAmbitWizard() {
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="ambit"
          serialNumber="f5e4d3c2b1a0"
          presetDefinitionId={DEFINITION_ID}
          onClose={vi.fn()}
        />,
      );
    }

    function mountAmbitSession() {
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      const applied = createDeviceCalibration({
        deviceId: DEVICE_ID,
        blocks: { par: { coefficients: { spec: 1.1893 } } },
      });
      server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
      const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
        body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
      });
      return { createSpy, reportSpy };
    }

    /** Past the restart at Connect, through the one reading and the approval, to the write. */
    async function captureAndApprove() {
      expect(
        await screen.findByText("iot.calibration.connect.restartRead", {}, { timeout: 5_000 }),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
      );
      await userEvent.type(await screen.findByRole("textbox"), "402.12");
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
      );

      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
      expect(
        await screen.findByText("iot.calibration.write.serialUnanswered", {}, { timeout: 5_000 }),
      ).toBeInTheDocument();
      return screen.getByRole("button", { name: "iot.calibration.write.action" });
    }

    function consoleTraffic(sent: string[]): string[] {
      return sent.filter((line) => line !== "hello");
    }

    function restartsIn(sent: string[]): number {
      return sent.filter((line) => line === "reboot").length;
    }

    beforeEach(() => {
      mountProcedure(AMBIT_DEFINITION);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    // The Connect restart already printed the name the unit holds; only the readback costs another.
    it("shows the name the Connect restart read and restarts once more to read the new one back", async () => {
      mountProcedure(namingDefinition("ambit"));
      const console = await attachAmbit();
      const { createSpy } = mountAmbitSession();
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="ambit"
          deviceName="Ambit 07"
          presetDefinitionId={DEFINITION_ID}
          onClose={vi.fn()}
        />,
      );

      expect(
        await screen.findByText("iot.calibration.connect.restartRead", {}, { timeout: 5_000 }),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      const question = await screen.findByText("iot.calibration.prompt.confirmName");
      const prompt = within(question.parentElement ?? question);
      expect(prompt.getByText("Ambit 01")).toBeInTheDocument();
      expect(prompt.getByText("Ambit 07")).toBeInTheDocument();
      expect(restartsIn(console.sent)).toBe(1);

      await userEvent.click(
        prompt.getByRole("button", { name: "iot.calibration.prompt.writeName" }),
      );
      await waitFor(() => expect(createSpy.called).toBe(true), { timeout: 5_000 });

      expect(createSpy.body).toMatchObject({
        unitName: { before: "Ambit 01", after: "Ambit 07" },
        payload: { unit_name: [{ name: "Ambit 07" }] },
      });
      expect(consoleTraffic(console.sent)).toEqual([
        "reboot",
        "get_spec_cal",
        "set_name,Ambit 07",
        "reboot",
      ]);
    });

    it.each([
      ["takes a name at the Ambit's 14 characters", "Ambit 07 row 3", false],
      ["refuses one a character over", "Ambit 07 row 3b", true],
    ])("%s", async (_case, deviceName, isRefused) => {
      mountProcedure(namingDefinition("ambit"));
      await attachAmbit();
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="ambit"
          deviceName={deviceName}
          presetDefinitionId={DEFINITION_ID}
          onClose={vi.fn()}
        />,
      );

      expect(
        await screen.findByText("iot.calibration.connect.restartRead", {}, { timeout: 5_000 }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("iot.calibration.connect.name.tooLong", { exact: false }) !== null,
      ).toBe(isRefused);
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toHaveProperty(
        "disabled",
        isRefused,
      );
    });

    it("records the unit before the session and after the write, restarting it once for each", async () => {
      const console = await attachAmbit();
      const { createSpy, reportSpy } = mountAmbitSession();
      renderAmbitWizard();

      expect(await screen.findByRole("status")).toHaveTextContent(
        "iot.calibration.connect.restartReading",
      );
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();

      await captureAndApprove();
      await writeToDevice();
      await waitFor(() => expect(reportSpy.called).toBe(true), { timeout: 5_000 });

      expect(createSpy.body).toMatchObject({
        preInfo: {
          family: "ambit",
          mac: "f5e4d3c2b1a0",
          firmwareVersion: "1.1.4",
          name: "Ambit 01",
          coefficients: { spec: 1, act: 1 },
          baseline: [1021, 987, 1103, 954, 1200, 1015],
          spectralCalibration: { reported: false },
          isComplete: true,
        },
      });
      expect(reportSpy.body).toMatchObject({
        postInfo: {
          family: "ambit",
          name: "Ambit 01",
          coefficients: { spec: 1.1893, act: 1 },
          spectralCalibration: { reported: false },
          isComplete: true,
        },
      });

      // What the driver records is what the run page reads it back as.
      expect(z.object({ preInfo: zAmbitDeviceState }).safeParse(createSpy.body).success).toBe(true);
      expect(z.object({ postInfo: zAmbitDeviceState }).safeParse(reportSpy.body).success).toBe(
        true,
      );

      // The write's own readback is the restart the state after it is read from.
      expect(consoleTraffic(console.sent)).toEqual([
        "reboot",
        "get_spec_cal",
        "get_par",
        "set_spec, 1.1893",
        "reboot",
        "get_spec_cal",
      ]);
    });

    it("does not restart a unit plugged in again for its write, whose run is on record", async () => {
      await attachAmbit();
      const { reportSpy } = mountAmbitSession();
      const onClose = vi.fn();
      const wizard = () => (
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="ambit"
          serialNumber="f5e4d3c2b1a0"
          presetDefinitionId={DEFINITION_ID}
          onClose={onClose}
        />
      );
      const view = render(wizard());
      await captureAndApprove();
      mountConnections();
      view.rerender(wizard());
      await screen.findByRole("button", { name: "iot.calibration.write.reconnect" });

      const again = await attachAmbit();
      view.rerender(wizard());
      await writeToDevice();
      await waitFor(() => expect(reportSpy.called).toBe(true), { timeout: 5_000 });

      // The write's own readback is the one restart.
      expect(consoleTraffic(again.sent)).toEqual(["set_spec, 1.1893", "reboot", "get_spec_cal"]);
    });

    // A second restart would keep the write step spinning for another 20 seconds, for a unit
    // that has already failed to come back once.
    it("leaves the state after the write out when the readback restart never comes back", async () => {
      const console = await attachAmbit({ restarts: [null, ""] });
      const { reportSpy } = mountAmbitSession();
      renderAmbitWizard();
      await userEvent.click(await captureAndApprove());
      const confirmButton = await screen.findByRole("button", {
        name: "iot.calibration.write.confirm.action",
      });

      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
      await userEvent.click(confirmButton);
      await waitFor(() => expect(restartsIn(console.sent)).toBe(2));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      await waitFor(() => expect(reportSpy.called).toBe(true));

      expect(reportSpy.body).toMatchObject({ writeResults: { par: { verified: false } } });
      expect(reportSpy.body).not.toHaveProperty("postInfo");
      expect(consoleTraffic(console.sent)).toEqual([
        "reboot",
        "get_spec_cal",
        "get_par",
        "set_spec, 1.1893",
        "reboot",
      ]);
    });

    // Nothing reached the unit, so this restart is the write's only one.
    it("restarts the unit for the state after a write that reached no readback", async () => {
      const console = await attachAmbit({ refusesSpec: true });
      const { reportSpy } = mountAmbitSession();
      renderAmbitWizard();

      await captureAndApprove();
      await writeToDevice();
      await waitFor(() => expect(reportSpy.called).toBe(true), { timeout: 5_000 });

      expect(reportSpy.body).toMatchObject({
        writeResults: { par: { verified: false } },
        postInfo: { family: "ambit", coefficients: { spec: 1, act: 1 }, isComplete: true },
      });
      expect(consoleTraffic(console.sent)).toEqual([
        "reboot",
        "get_spec_cal",
        "get_par",
        "set_spec, 1.1893",
        "reboot",
        "get_spec_cal",
      ]);
    });

    it("ends a restart the unit did not come back from on a message, and restarts it again", async () => {
      const console = await attachAmbit({ restarts: ["rst:0x1 boot:0x13\n"] });
      renderAmbitWizard();

      expect(
        await screen.findByText("iot.calibration.connect.restartFailed", {}, { timeout: 5_000 }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();

      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.connect.restartRetry" }),
      );

      expect(
        await screen.findByText("iot.calibration.connect.restartRead", {}, { timeout: 5_000 }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      expect(consoleTraffic(console.sent)).toEqual(["reboot", "reboot", "get_spec_cal"]);
    });
  });

  // A run left approved when the tab closed had no later path to the hardware at all.
  describe("a session that only writes", () => {
    const APPLIED = createDeviceCalibration({ deviceId: DEVICE_ID, writtenToDeviceAt: null });

    function mountReport() {
      return server.mount(contract.iot.reportDeviceCalibrationWrite, {
        body: { ...APPLIED, writtenToDeviceAt: "2026-09-02T09:00:00.000Z" },
      });
    }

    function renderWriteOnly(calibration: DeviceCalibration, definitionVersion: number) {
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          writeSession={{ calibration, definitionId: DEFINITION_ID, definitionVersion }}
          onClose={vi.fn()}
        />,
      );
    }

    it("connects, writes the approved calibration and records it", async () => {
      const device = attachMiniPar([]);
      server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: releasedAs(DEFINITION, 1),
      });
      const reportSpy = mountReport();
      renderWriteOnly(APPLIED, 1);

      // No procedure to choose and nothing to measure: connect, then write.
      expect(await screen.findByText("iot.calibration.connect.connected")).toBeInTheDocument();
      expect(screen.queryByRole("radio")).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      // Writing is the whole point of this session, so finishing without it is not offered;
      // leaving is, and it claims nothing about the device.
      const writeButton = await screen.findByRole("button", {
        name: "iot.calibration.write.action",
      });
      expect(screen.queryByRole("button", { name: "iot.calibration.write.skip" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "iot.calibration.cta.cancel" }),
      ).toBeInTheDocument();
      await userEvent.click(writeButton);
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.confirm.action" }),
      );

      expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
      await waitFor(() => {
        expect(reportSpy.called).toBe(true);
      });
      expect(reportSpy.params.calibrationId).toBe(APPLIED.id);
      // Connecting reads nothing the unit holds: both reads are the write's, before and after.
      expect(device.sent.filter((command) => command === "get_cal_par")).toHaveLength(2);
    });

    // The name step is a capture step, and this session never runs the capture.
    it("is not held back by a name it never sends", async () => {
      server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: releasedAs(namingDefinition("minipar"), 1),
      });
      attachMiniPar([]);
      const applied = createDeviceCalibration({ deviceId: DEVICE_ID, writtenToDeviceAt: null });
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          deviceName="Bench,7"
          writeSession={{
            calibration: applied,
            definitionId: DEFINITION_ID,
            definitionVersion: 1,
          }}
          onClose={vi.fn()}
        />,
      );

      await screen.findByText("iot.calibration.connect.connected");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      expect(
        screen.queryByRole("link", { name: "iot.calibration.connect.name.openDevice" }),
      ).toBeNull();
    });

    // The check after a write is the procedure's own, so a manager who cannot open the
    // procedure would otherwise write with that check silently left out.
    it("writes nothing and says why when the procedure cannot be read", async () => {
      const device = attachMiniPar([]);
      server.mount(contract.iot.getCalibrationDefinitionVersion, {
        status: 403,
        body: { message: "Forbidden" },
      });
      const reportSpy = mountReport();
      renderWriteOnly(APPLIED, 1);

      expect(
        await screen.findByText("iot.calibration.write.procedureUnreadable"),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      expect(screen.queryByRole("button", { name: "iot.calibration.write.action" })).toBeNull();
      expect(reportSpy.called).toBe(false);
      expect(device.sent).not.toContain("get_cal_par");
    });

    it("stops offering the write when a later read of the procedure is refused", async () => {
      attachMiniPar([]);
      server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: releasedAs(DEFINITION, 1),
      });
      const queryClient = createTestQueryClient();
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          writeSession={{
            calibration: APPLIED,
            definitionId: DEFINITION_ID,
            definitionVersion: 1,
          }}
          onClose={vi.fn()}
        />,
        { queryClient },
      );
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });

      server.mount(contract.iot.getCalibrationDefinitionVersion, {
        status: 403,
        body: { message: "Forbidden" },
      });
      await act(() => queryClient.refetchQueries());

      expect(
        await screen.findByText("iot.calibration.write.procedureUnreadable"),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });

    it("checks the write with the version its run recorded while a later one is the latest release", async () => {
      attachMiniPar([], undefined, "1.05");
      const versionTwo = releasedAs(
        createCalibrationDefinition({
          ...DEFINITION_WITH_CHECK,
          captureProcedure: {
            ...DEFINITION_WITH_CHECK.captureProcedure,
            verify: [
              {
                kind: "read",
                series: "par_recheck",
                read: [{ instrument: "dut", command: "par", as: "par" }],
              },
            ],
          },
        }),
        2,
      );
      const routeSpy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
        body: versionTwo,
      });
      const versionSpy = server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: releasedAs(DEFINITION_WITH_CHECK, 1),
      });
      const reportSpy = mountReport();
      renderWriteOnly(APPLIED, 1);

      expect(await screen.findByText("iot.calibration.connect.runsVersion:1")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.action" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.confirm.action" }),
      );

      // Version 1's check: the operator's reference beside the calibrated read.
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" }),
      );
      await userEvent.type(await screen.findByRole("textbox"), "398.5");
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.prompt.submit" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.keepReading" }),
      );

      await waitFor(() => {
        expect(reportSpy.callCount).toBe(2);
      });
      expect(reportSpy.body).toMatchObject({
        verification: { par_check: [{ par: 398.1, par_ref: 398.5 }] },
      });
      expect(versionSpy.params).toMatchObject({ definitionId: DEFINITION_ID, version: "1" });
      expect(routeSpy.called).toBe(false);
    });

    it("holds back a unit whose firmware the run's version does not apply to, and says why", async () => {
      const device = attachMiniPar([], undefined, "1.06");
      server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: {
          ...releasedAs(DEFINITION, 1),
          minFirmwareVersion: "1.03",
          maxFirmwareVersion: "1.05",
        },
      });
      renderWriteOnly(APPLIED, 1);

      expect(
        await screen.findByText(
          "iot.calibration.connect.outsideVersion:1:errors.firmwareRange.between:1.06",
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      expect(screen.queryByText("iot.calibration.connect.runsVersion:1")).toBeNull();
      expect(device.sent).toEqual([]);
    });
  });

  describe("the version a unit runs", () => {
    function refusal(code: string, status: number, details: unknown) {
      return {
        defined: false,
        code: "BAD_REQUEST",
        status,
        message: code,
        data: { code, details },
      };
    }

    function versionRoute(answer: (firmware: string | null) => Response) {
      server.use(
        http.get(`${API_URL}/api/v1/calibration-definitions/:definitionId/version`, ({ request }) =>
          answer(new URL(request.url).searchParams.get("firmware")),
        ),
      );
    }

    it("records the run against the version the route picked", async () => {
      attachMiniPar([420, 150, 8.33]);
      const versionSpy = mountProcedure(DEFINITION);
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await captureThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(versionSpy.calls[0].query).not.toHaveProperty("firmware");
      expect(createSpy.body).toMatchObject({ definitionId: DEFINITION_ID, definitionVersion: 1 });
    });

    it("shows the latest release first, then asks with the unit's firmware and runs what fits", async () => {
      attachMiniPar([420, 150, 8.33], undefined, "1.05");
      const versionSpy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
        body: (call: SpyCall) =>
          call.query.firmware === "1.05" ? releasedAs(DEFINITION, 1) : releasedAs(DEFINITION, 2),
      });
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      expect(await screen.findByText("iot.calibration.connect.runsVersion:1")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(versionSpy.calls.map((call) => call.query.firmware)).toEqual([undefined, "1.05"]);
      expect(createSpy.body).toMatchObject({ definitionVersion: 1, firmwareVersion: "1.05" });
    });

    it("refuses a unit outside every range in words, before anything is measured", async () => {
      const device = attachMiniPar([420, 150, 8.33], undefined, "1.02");
      versionRoute((firmware) =>
        firmware === "1.02"
          ? HttpResponse.json(
              refusal("FIRMWARE_OUT_OF_RANGE", 400, {
                firmwareVersion: "1.02",
                ranges: [{ version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" }],
              }),
              { status: 400 },
            )
          : HttpResponse.json(releasedAs(DEFINITION, 1)),
      );
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(
        await screen.findByText(
          "errors.reason.FIRMWARE_OUT_OF_RANGE:1.02:errors.firmwareRange.between",
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      expect(device.sent).toEqual(ON_CONNECT);
    });

    it("runs a unit that reports no firmware on the earlier version open to it", async () => {
      attachMiniPar([420, 150, 8.33]);
      const versionSpy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
        body: (call: SpyCall) =>
          call.query.firmwareUnreported === "true"
            ? releasedAs(DEFINITION, 1)
            : { ...releasedAs(DEFINITION, 2), minFirmwareVersion: "1.06" },
      });
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      expect(await screen.findByText("iot.calibration.connect.runsVersion:1")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await screen.findByRole("button", { name: "iot.calibration.review.approve" });

      expect(versionSpy.calls.map((call) => call.query)).toEqual([
        {},
        { firmwareUnreported: "true" },
      ]);
      expect(createSpy.body).toMatchObject({ definitionVersion: 1 });
      expect(createSpy.body).not.toHaveProperty("firmwareVersion");
    });

    it("refuses a unit that reports no firmware when every version has a range", async () => {
      const device = attachMiniPar([420, 150, 8.33]);
      const ranges = [{ version: 1, minFirmwareVersion: "1.06", maxFirmwareVersion: null }];
      server.use(
        http.get(
          `${API_URL}/api/v1/calibration-definitions/:definitionId/version`,
          ({ request }) =>
            new URL(request.url).searchParams.has("firmwareUnreported")
              ? HttpResponse.json(refusal("FIRMWARE_NOT_REPORTED", 400, { ranges }), {
                  status: 400,
                })
              : HttpResponse.json({ ...releasedAs(DEFINITION, 1), minFirmwareVersion: "1.06" }),
        ),
      );
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(
        await screen.findByText("errors.reason.FIRMWARE_NOT_REPORTED:errors.firmwareRange.from"),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      expect(screen.queryByText(/iot\.calibration\.connect\.runsVersion/)).toBeNull();
      expect(device.sent).toEqual(ON_CONNECT);
    });

    it("says a calibration with no release cannot calibrate a device", async () => {
      attachMiniPar([420]);
      versionRoute(() =>
        HttpResponse.json(
          refusal("CALIBRATION_NOT_RELEASED", 404, { definitionName: "MiniPAR bench" }),
          { status: 404 },
        ),
      );
      renderWizard();

      await userEvent.click(await screen.findByRole("radio"));

      expect(
        await screen.findByText("errors.reason.CALIBRATION_NOT_RELEASED:MiniPAR bench"),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });

    describe("when a newer version is released during the session", () => {
      withSerialPorts();

      function release(procedure: CalibrationDefinition["captureProcedure"], version: number) {
        return server.mount(contract.iot.getCalibrationVersionForFirmware, {
          body: releasedAs({ ...DEFINITION, captureProcedure: procedure }, version),
        });
      }

      function renderReleasedRun() {
        const queryClient = createTestQueryClient();
        render(
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="minipar"
            serialNumber={SERIAL}
            presetDefinitionId={DEFINITION_ID}
            onClose={vi.fn()}
          />,
          { queryClient },
        );
        return queryClient;
      }

      it("keeps the lamp and records the version it started on", async () => {
        attachMiniPar([420], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
        });
        release(LAMP_PROCEDURE, 1);
        const queryClient = renderReleasedRun();
        const supply = await connectLamp();
        await pressNext();
        const reading = await screen.findByRole("textbox");

        const versionSpy = release(OTHER_RIG, 2);
        await act(() => queryClient.invalidateQueries());
        expect(versionSpy.called).toBe(true);

        await userEvent.type(reading, "402.12");
        expect(supply.sent).toEqual([KIPRIM_COMMANDS.IDENTIFY, KIPRIM_COMMANDS.setCurrent(0.8)]);
        expect(supply.transport.isConnected()).toBe(true);

        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.prompt.submit" }),
        );
        await screen.findByRole("button", { name: "iot.calibration.review.approve" });
        expect(createSpy.body).toMatchObject({
          definitionVersion: 1,
          payload: { par_sweep: [{ stimulus: 0.8, par_raw: 420, par_ref: 402.12 }] },
        });
      });

      it("sends the readings again under the version they were taken with", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        server.mount(contract.iot.createCalibrationRun, { status: 503 });
        const queryClient = renderReleasedRun();
        await pressNext();
        await answerThreePoints();
        await screen.findByText("iot.calibration.capture.submitFailed");

        release(DEFINITION.captureProcedure, 2);
        await act(() => queryClient.invalidateQueries());
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
        });
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
        );

        await screen.findByRole("button", { name: "iot.calibration.review.approve" });
        expect(createSpy.body).toMatchObject({ definitionVersion: 1 });
      });

      it("checks the write with the steps of the version it ran", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
        server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
        });
        server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
        server.mount(contract.iot.reportDeviceCalibrationWrite, { body: applied });
        release(DEFINITION_WITH_CHECK.captureProcedure, 1);
        const queryClient = renderReleasedRun();
        await pressNext();
        await answerThreePoints();
        const approve = await screen.findByRole("button", {
          name: "iot.calibration.review.approve",
        });

        release(DEFINITION.captureProcedure, 2);
        await act(() => queryClient.invalidateQueries());
        await userEvent.click(approve);
        await writeToDevice();

        expect(
          await screen.findByText("Keep both sensors in the same light for the check reading."),
        ).toBeInTheDocument();
      });

      it("goes back to Connect when a retry finds it needs another instrument", async () => {
        const device = attachMiniPar([420], undefined, "1.05");
        release(LAMP_PROCEDURE, 1);
        const queryClient = renderReleasedRun();
        const supply = await connectLamp();
        await pressNext();
        await screen.findByRole("textbox");
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));
        await screen.findByText("iot.calibration.capture.stopped");
        const sentBefore = device.sent.length;

        release(OTHER_RIG, 2);
        await act(() => queryClient.invalidateQueries());
        await pressRetry();

        expect(await screen.findByText("iot.calibration.connect.rigChanged")).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.connect.runsVersion:2")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        await waitFor(() => {
          expect(supply.transport.isConnected()).toBe(false);
        });
        expect(device.sent).toHaveLength(sentBefore);
      });
    });

    describe("a test run of the open draft, from the calibration's own page", () => {
      const DRAFT = createCalibrationDefinitionDetail({ ...DEFINITION, name: "MiniPAR bench" });

      const RELEASED = { ...DRAFT, isDraft: false, latestReleasedVersion: 1 };

      /** What the server holds from here on, whatever the page loaded before. */
      function serverHolds(definition: CalibrationDefinitionDetail) {
        return server.mount(contract.iot.getCalibrationDefinition, { body: definition });
      }

      function renderDraftRun(overrides: Partial<CalibrationDefinitionDetail> = {}) {
        const versionSpy = mountProcedure({ ...DRAFT, ...overrides });
        const onClose = vi.fn();
        const queryClient = createTestQueryClient();
        render(
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="minipar"
            serialNumber={SERIAL}
            presetDefinitionId={DEFINITION_ID}
            runsDraft
            onClose={onClose}
          />,
          { queryClient },
        );
        return { versionSpy, onClose, queryClient };
      }

      async function stopRun() {
        await screen.findByRole("button", { name: "iot.calibration.prompt.continue" });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));
        await screen.findByText("iot.calibration.capture.stopped");
      }

      function expectOnlyClose() {
        expect(screen.queryByRole("button", { name: "iot.calibration.capture.retry" })).toBeNull();
        expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
      }

      it("records a test run, naming no version", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionVersionId: null }),
        });
        const { versionSpy } = renderDraftRun({ minFirmwareVersion: "1.05" });

        await screen.findByText("iot.calibration.connect.connected");
        expect(screen.queryByText(/iot\.calibration\.connect\.runsVersion/)).toBeNull();
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await answerThreePoints();
        await screen.findByText("iot.calibration.review.testRun");

        expect(versionSpy.called).toBe(false);
        expect(createSpy.body).not.toHaveProperty("definitionVersion");
        expect(createSpy.body).toMatchObject({
          definitionId: DEFINITION_ID,
          firmwareVersion: "1.05",
        });
      });

      it("holds back a unit outside the draft's own range, before anything is measured", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun({ minFirmwareVersion: "1.06" });

        expect(
          await screen.findByText(
            "iot.calibration.connect.outsideDraft:errors.firmwareRange.from:1.05",
          ),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(device.sent).toEqual(ON_CONNECT);
      });

      it("holds back a unit that reports no firmware from a draft with a range", async () => {
        attachMiniPar([420, 150, 8.33]);
        renderDraftRun({ maxFirmwareVersion: "1.05" });

        expect(
          await screen.findByText(
            "iot.calibration.connect.outsideDraftUnreported:errors.firmwareRange.upTo",
          ),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      });

      it("holds back a draft released since the page opened", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun({ isDraft: false });

        expect(
          await screen.findByText("iot.calibration.connect.draftReleased"),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      });

      it("asks before Next, and measures nothing on a draft released since the page loaded", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun();
        await screen.findByText("iot.calibration.connect.connected");

        serverHolds(RELEASED);
        await pressNext();

        expect(
          await screen.findByText("iot.calibration.connect.draftReleased"),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.prompt.continue" }),
        ).toBeNull();
        expect(device.sent).toEqual(ON_CONNECT);
      });

      it("asks before Next, and measures nothing on a unit the draft's range now leaves out", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun({ minFirmwareVersion: "1.03" });
        await screen.findByText("iot.calibration.connect.connected");

        serverHolds({ ...DRAFT, minFirmwareVersion: "1.06" });
        await pressNext();

        expect(
          await screen.findByText(
            "iot.calibration.connect.outsideDraft:errors.firmwareRange.from:1.05",
          ),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(device.sent).toEqual(ON_CONNECT);
      });

      it("asks before a stopped run is retried, and leaves only Close once the draft is released", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun();
        await pressNext();
        await stopRun();

        serverHolds(RELEASED);
        await pressRetry();

        expect(
          await screen.findByText("iot.calibration.connect.draftReleased"),
        ).toBeInTheDocument();
        expectOnlyClose();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.prompt.continue" }),
        ).toBeNull();
        expect(device.sent).toEqual(ON_CONNECT);
      });

      it("asks before a run that computed nothing is retried, and leaves only Close once the draft is released", async () => {
        const device = attachMiniPar([420, 150, 8.33, 420, 150, 8.33], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({
            deviceId: DEVICE_ID,
            definitionVersionId: null,
            status: "compute_failed",
            blocks: null,
          }),
        });
        renderDraftRun();
        await pressNext();
        await answerThreePoints();
        await screen.findByText("iot.calibration.review.computeFailed");

        serverHolds(RELEASED);
        await pressRetry();

        expect(
          await screen.findByText("iot.calibration.connect.draftReleased"),
        ).toBeInTheDocument();
        expectOnlyClose();
        expect(screen.getByText("iot.calibration.review.computeFailed")).toBeInTheDocument();
        expect(device.sent).toHaveLength(ON_CONNECT.length + 3);
        expect(createSpy.callCount).toBe(1);
      });

      it("starts nothing while the server cannot be asked, says so, and tries again", async () => {
        const device = attachMiniPar([420, 150, 8.33], undefined, "1.05");
        renderDraftRun();
        await screen.findByText("iot.calibration.connect.connected");

        server.use(
          http.get(`${API_URL}/api/v1/calibration-definitions/:definitionId`, () =>
            HttpResponse.error(),
          ),
        );
        await pressNext();

        expect(
          await screen.findByText("iot.calibration.connect.draftUnchecked"),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.prompt.continue" }),
        ).toBeNull();

        serverHolds(DRAFT);
        await pressNext();
        await stopRun();

        expect(screen.queryByText("iot.calibration.connect.draftUnchecked")).toBeNull();
        expect(device.sent).toEqual(ON_CONNECT);
      });

      it("measures with the steps an edit left, when the bench stays the same", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: DEVICE_ID, definitionVersionId: null }),
        });
        renderDraftRun();
        await screen.findByText("iot.calibration.connect.connected");

        const steps = DRAFT.captureProcedure.steps.map((entry) =>
          entry.kind === "sweep" ? { ...entry, series: "par_resweep" } : entry,
        );
        serverHolds({ ...DRAFT, captureProcedure: { ...DRAFT.captureProcedure, steps } });
        await pressNext();
        await answerThreePoints();
        await screen.findByText("iot.calibration.review.testRun");

        expect(createSpy.body).toMatchObject({ payload: { par_resweep: [{}, {}, {}] } });
      });

      describe("on a bench with a lamp on a port of its own", () => {
        withSerialPorts();

        it("keeps the lamp connected through the question when the draft is unchanged", async () => {
          attachMiniPar([420], undefined, "1.05");
          renderDraftRun({ captureProcedure: LAMP_PROCEDURE });
          const supply = await connectLamp();

          const askSpy = serverHolds({ ...DRAFT, captureProcedure: LAMP_PROCEDURE });
          await pressNext();
          await screen.findByRole("textbox");

          expect(askSpy.callCount).toBe(1);
          expect(supply.transport.isConnected()).toBe(true);
          expect(supply.sent).toEqual([KIPRIM_COMMANDS.IDENTIFY, KIPRIM_COMMANDS.setCurrent(0.8)]);
        });

        it("leaves the lamp alone when an edit reaches the page while the bench measures", async () => {
          attachMiniPar([420], undefined, "1.05");
          const createSpy = server.mount(contract.iot.createCalibrationRun, {
            status: 201,
            body: createCalibrationRun({ deviceId: DEVICE_ID, definitionVersionId: null }),
          });
          const { queryClient } = renderDraftRun({ captureProcedure: LAMP_PROCEDURE });
          const supply = await connectLamp();
          await pressNext();
          const reading = await screen.findByRole("textbox");

          const refetch = serverHolds({ ...DRAFT, captureProcedure: OTHER_RIG });
          await act(() => queryClient.invalidateQueries());
          expect(refetch.called).toBe(true);

          await userEvent.type(reading, "402.12");
          expect(supply.sent).toEqual([KIPRIM_COMMANDS.IDENTIFY, KIPRIM_COMMANDS.setCurrent(0.8)]);
          expect(supply.transport.isConnected()).toBe(true);

          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.prompt.submit" }),
          );
          await screen.findByText("iot.calibration.review.testRun");
          expect(createSpy.body).toMatchObject({
            payload: { par_sweep: [{ stimulus: 0.8, par_raw: 420, par_ref: 402.12 }] },
          });
        });

        it("goes back to Connect when a retry finds the draft needs another instrument", async () => {
          const device = attachMiniPar([420], undefined, "1.05");
          renderDraftRun({ captureProcedure: LAMP_PROCEDURE });
          const supply = await connectLamp();
          await pressNext();
          await screen.findByRole("textbox");
          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.capture.stop" }),
          );
          await screen.findByText("iot.calibration.capture.stopped");
          const sentBefore = device.sent.length;

          serverHolds({ ...DRAFT, captureProcedure: OTHER_RIG });
          await pressRetry();

          expect(await screen.findByText("iot.calibration.connect.rigChanged")).toBeInTheDocument();
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
          await waitFor(() => {
            expect(supply.transport.isConnected()).toBe(false);
          });
          expect(device.sent).toHaveLength(sentBefore);
        });
      });

      it("keeps the readings but offers no retry once the draft was released under the run", async () => {
        attachMiniPar([420, 150, 8.33], undefined, "1.05");
        const createSpy = server.mount(contract.iot.createCalibrationRun, {
          status: 400,
          body: refusal("NO_OPEN_DRAFT", 400, { definitionName: "MiniPAR bench" }),
        });
        const { onClose } = renderDraftRun();

        await screen.findByText("iot.calibration.connect.connected");
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await answerThreePoints();

        expect(
          await screen.findByText("errors.reason.NO_OPEN_DRAFT:MiniPAR bench"),
        ).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.capture.series")).toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
        ).toBeNull();
        expect(createSpy.callCount).toBe(1);

        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));
        await waitFor(() => {
          expect(onClose).toHaveBeenCalledTimes(1);
        });
      });
    });
  });

  // A write goes to whatever is on the port, and two units of one family on a bench is the
  // ordinary case, so the unit is held against the device the calibration belongs to.
  describe("writing to the unit on the port", () => {
    const OTHER_SERIAL = "A4:CF:12:AA:93:B1";

    beforeEach(() => {
      server.mount(contract.iot.getCalibrationDefinitionVersion, {
        body: releasedAs(DEFINITION, 1),
      });
    });

    function mountWrite(blocks?: DeviceCalibration["blocks"]) {
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
      const applied = createDeviceCalibration({
        deviceId: DEVICE_ID,
        ...(blocks === undefined ? {} : { blocks }),
      });
      server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
      const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
        body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
      });
      return { applied, reportSpy };
    }

    function writeSessionWizard(applied: ReturnType<typeof createDeviceCalibration>) {
      return (
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          deviceName="MiniPAR 02"
          writeSession={{ calibration: applied, definitionId: DEFINITION_ID, definitionVersion: 1 }}
          onClose={vi.fn()}
        />
      );
    }

    async function approveCapture() {
      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );
    }

    async function pressWriteAgain() {
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.again" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.confirm.action" }),
      );
    }

    it("names the device and asks before it writes, and writes only on Write", async () => {
      const console = attachMiniPar([420, 150, 8.33]);
      const { reportSpy } = mountWrite();
      renderWizard();

      await approveCapture();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.action" }),
      );

      expect(await screen.findByText("iot.calibration.write.confirm.title")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.write.confirm.serial")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.write.confirm.body")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.cancel" }));
      await waitFor(() => {
        expect(screen.queryByText("iot.calibration.write.confirm.title")).toBeNull();
      });
      expect(console.sent.some((command) => command.startsWith("cal_par"))).toBe(false);
      expect(reportSpy.called).toBe(false);

      await writeToDevice();

      expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
      expect(console.sent.some((command) => command.startsWith("cal_par"))).toBe(true);
      await waitFor(() => {
        expect(reportSpy.called).toBe(true);
      });
    });

    // The dialog stays clickable while it closes, so a second click reaches Write before the first
    // one's coefficients have been answered.
    it("sends the coefficients once for a double click on Write", async () => {
      const console = attachMiniPar([420, 150, 8.33]);
      const { reportSpy } = mountWrite();
      renderWizard();
      await approveCapture();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.action" }),
      );

      const confirm = await screen.findByRole("button", {
        name: "iot.calibration.write.confirm.action",
      });
      act(() => {
        confirm.click();
        confirm.click();
      });

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
      });
      expect(console.sent.filter((command) => command.startsWith("cal_par_slope"))).toHaveLength(1);
      expect(reportSpy.callCount).toBe(1);
    });

    describe("from a page left open while the device's calibrations changed", () => {
      const PAR_AND_LED = {
        par: { coefficients: { slope: 0.96, intercept: -1.08 } },
        led: { coefficients: { gain: 0.8 } },
      };

      it("writes nothing when a later approval has replaced the calibration, and says so", async () => {
        const console = attachMiniPar([420, 150, 8.33]);
        const { applied, reportSpy } = mountWrite();
        renderWizard();
        await approveCapture();

        const read = server.mount(contract.iot.getRunDeviceCalibration, {
          body: {
            ...applied,
            supersededAt: REPLACED_AT,
            blockSupersededAt: { par: REPLACED_AT },
          },
        });
        await writeToDevice();

        expect(await screen.findByText("iot.calibration.done.supersededHint")).toBeInTheDocument();
        expect(read.params.runId).toBe(applied.runId);
        expect(console.sent.some((command) => command.startsWith("cal_par"))).toBe(false);
        expect(reportSpy.called).toBe(false);
      });

      it("writes only the blocks still in force", async () => {
        attachMiniPar([420, 150, 8.33]);
        const { applied } = mountWrite(PAR_AND_LED);
        renderWizard();
        await approveCapture();

        const ledReplaced = { ...applied, blockSupersededAt: { par: null, led: REPLACED_AT } };
        server.mount(contract.iot.getRunDeviceCalibration, { body: ledReplaced });
        const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
          body: ledReplaced,
        });
        await writeToDevice();

        await waitFor(() => {
          expect(reportSpy.body).toMatchObject({ writeResults: { par: { verified: true } } });
        });
        expect(reportSpy.body).not.toHaveProperty("writeResults.led");
        expect(screen.getByText("iot.calibration.write.replaced")).toBeInTheDocument();
      });

      it.each([403, 500])(
        "writes what it holds when the calibration's read ends in a %i",
        async (status) => {
          const console = attachMiniPar([420, 150, 8.33]);
          const { reportSpy } = mountWrite();
          const read = server.mount(contract.iot.getRunDeviceCalibration, { status });
          renderWizard();
          await approveCapture();
          await writeToDevice();

          await waitFor(() => {
            expect(reportSpy.body).toMatchObject({ writeResults: { par: { verified: true } } });
          });
          expect(read.callCount).toBe(1);
          expect(console.sent).toContain("cal_par_slope,0.96");
        },
      );

      it("sends nothing when the page is left while the calibration is read before the write", async () => {
        const console = attachMiniPar([420, 150, 8.33]);
        const { applied, reportSpy } = mountWrite();
        const answer = Promise.withResolvers<void>();
        const read = server.mount(contract.iot.getRunDeviceCalibration, {
          body: applied,
          unblock: answer.promise,
        });
        const queryClient = createTestQueryClient();
        const keepAnswer = vi.spyOn(queryClient, "setQueryData");
        const { unmount } = render(
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="minipar"
            serialNumber={SERIAL}
            onClose={vi.fn()}
          />,
          { queryClient },
        );
        await approveCapture();
        await writeToDevice();
        await waitFor(() => {
          expect(read.called).toBe(true);
        });
        const sentBefore = console.sent.length;

        unmount();
        answer.resolve();
        await waitFor(() => {
          expect(keepAnswer).toHaveBeenCalled();
        });

        expect(console.sent).toHaveLength(sentBefore);
        expect(reportSpy.called).toBe(false);
      });

      it("names a block it wrote that the answer to its report calls replaced, and does not end as confirmed", async () => {
        attachMiniPar([420, 150, 8.33]);
        const { applied } = mountWrite(PAR_AND_SPEC);
        server.mount(contract.iot.reportDeviceCalibrationWrite, {
          body: {
            ...applied,
            blockSupersededAt: { par: REPLACED_AT, spec: null },
            writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
          },
        });
        renderWizard();
        await approveCapture();
        await writeToDevice();

        expect(
          await screen.findByText("iot.calibration.write.replacedSince:1:par"),
        ).toBeInTheDocument();
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
        });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));

        expect(
          await screen.findByText("iot.calibration.write.replacedSince:1:par"),
        ).toBeInTheDocument();
        expect(screen.queryByText("iot.calibration.done.writtenHint")).toBeNull();
      });

      it("names the blocks of an unverified write that a later approval replaced before it was sent again", async () => {
        const console = attachMiniPar([420, 150, 8.33]);
        const { applied, reportSpy } = mountWrite();
        renderWizard();
        await approveCapture();
        const { send } = console.transport;
        console.transport.send = (payload) =>
          payload.startsWith("cal_par_intercept")
            ? Promise.reject(new Error("The device stopped answering"))
            : send(payload);
        await writeToDevice();
        const again = await screen.findByRole("button", { name: "iot.calibration.write.again" });
        const sentBefore = console.sent.length;

        server.mount(contract.iot.getRunDeviceCalibration, {
          body: {
            ...applied,
            supersededAt: REPLACED_AT,
            blockSupersededAt: { par: REPLACED_AT },
          },
        });
        await userEvent.click(again);
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.write.confirm.action" }),
        );

        expect(
          await screen.findByText("iot.calibration.write.replacedSince:1:par"),
        ).toBeInTheDocument();
        expect(screen.queryByText("iot.calibration.done.supersededHint")).toBeNull();
        expect(console.sent).toHaveLength(sentBefore);
        expect(reportSpy.callCount).toBe(1);
      });

      it("warns at the end of a block in force that may be on the unit in part, beside a replaced one", async () => {
        const console = attachMiniPar([420, 150, 8.33]);
        const { applied } = mountWrite(PAR_AND_SPEC);
        server.mount(contract.iot.reportDeviceCalibrationWrite, {
          body: { ...applied, blockSupersededAt: { par: REPLACED_AT, spec: null } },
        });
        renderWizard();
        await approveCapture();
        refuseCommands(console).push("set_spec_coeff,1");
        await writeToDevice();
        await screen.findByRole("button", { name: "iot.calibration.write.again" });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));

        expect(await screen.findByText("iot.calibration.done.unconfirmedHint")).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.write.partial")).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.write.replacedSince:1:par")).toBeInTheDocument();
      });

      it("says at the end that a second write is not on record, beside the block replaced since the first", async () => {
        const console = attachMiniPar([420, 150, 8.33]);
        const { applied } = mountWrite(PAR_AND_SPEC);
        renderWizard();
        await approveCapture();
        const refused = refuseCommands(console);
        refused.push("set_spec_coeff,1");
        await writeToDevice();
        await screen.findByRole("button", { name: "iot.calibration.write.again" });

        server.mount(contract.iot.getRunDeviceCalibration, {
          body: { ...applied, blockSupersededAt: { par: REPLACED_AT, spec: null } },
        });
        server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
        refused.length = 0;
        await pressWriteAgain();
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.write.finishUnrecorded" }),
        );

        expect(await screen.findByText("iot.calibration.done.notRecordedHint")).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.write.replacedSince:1:par")).toBeInTheDocument();
        expect(screen.queryByText("iot.calibration.write.partial")).toBeNull();
      });

      it("ends as confirmed when the one block not verified never reached the unit and was replaced since", async () => {
        const console = attachMiniPar([420, 150, 8.33]);
        const { applied, reportSpy } = mountWrite(PAR_AND_SPEC);
        renderWizard();
        await approveCapture();
        const refused = refuseCommands(console);
        refused.push("get_cal_par");
        await writeToDevice();
        await screen.findByRole("button", { name: "iot.calibration.write.again" });
        expect(reportSpy.body).toMatchObject({
          writeResults: { par: { verified: false }, spec: { verified: true } },
        });

        const parReplaced = { ...applied, blockSupersededAt: { par: REPLACED_AT, spec: null } };
        server.mount(contract.iot.getRunDeviceCalibration, { body: parReplaced });
        const secondReport = server.mount(contract.iot.reportDeviceCalibrationWrite, {
          body: parReplaced,
        });
        await pressWriteAgain();

        expect(await screen.findByText("iot.calibration.write.replaced")).toBeInTheDocument();
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
        });
        expect(secondReport.body).toMatchObject({ writeResults: { spec: { verified: true } } });
        expect(screen.queryByRole("button", { name: "iot.calibration.write.again" })).toBeNull();
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));

        expect(await screen.findByText("iot.calibration.done.writtenHint")).toBeInTheDocument();
      });

      it("offers no other write once the answer to its report calls the one unverified block replaced", async () => {
        const console = attachMiniPar([420, 150, 8.33]);
        const { applied } = mountWrite(PAR_AND_SPEC);
        server.mount(contract.iot.reportDeviceCalibrationWrite, {
          body: { ...applied, blockSupersededAt: { par: REPLACED_AT, spec: null } },
        });
        renderWizard();
        await approveCapture();
        const refused = refuseCommands(console);
        refused.push("get_cal_par");
        await writeToDevice();

        expect(await screen.findByText("iot.calibration.write.replaced")).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.write.failed")).toBeInTheDocument();
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
        });
        expect(screen.queryByRole("button", { name: "iot.calibration.write.again" })).toBeNull();
        expect(screen.queryByText("iot.calibration.write.replacedSince:1:par")).toBeNull();
      });

      it("does not say of a block it wrote that a later approval kept it from being written", async () => {
        const console = attachMiniPar([420, 150, 8.33]);
        const { applied, reportSpy } = mountWrite(PAR_AND_SPEC);
        renderWizard();
        await approveCapture();
        const refused = refuseCommands(console);
        refused.push("set_spec_coeff,1");
        await writeToDevice();
        await screen.findByText("iot.calibration.write.partial");

        const parReplaced = { ...applied, blockSupersededAt: { par: REPLACED_AT, spec: null } };
        server.mount(contract.iot.getRunDeviceCalibration, { body: parReplaced });
        server.mount(contract.iot.reportDeviceCalibrationWrite, { body: parReplaced });
        refused.length = 0;
        await pressWriteAgain();

        expect(
          await screen.findByText("iot.calibration.write.replacedSince:1:par"),
        ).toBeInTheDocument();
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
        });
        expect(reportSpy.callCount).toBe(1);
        expect(screen.queryByText("iot.calibration.write.replaced")).toBeNull();
      });
    });

    // The platform reads a MiniPAR's serial, so one that reports none did not say rather than
    // being a family the platform cannot read.
    it("warns that a MiniPAR which reported no serial went unchecked, and reports no serial for it", async () => {
      await connectMiniPar([420, 150, 8.33]);
      const { reportSpy } = mountWrite();
      renderWizard();

      await approveCapture();

      expect(await screen.findByText("iot.calibration.write.serialUnanswered")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.ambitSerialFirmware")).toBeNull();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.action" }),
      );

      expect(
        await screen.findByText("iot.calibration.write.confirm.unanswered"),
      ).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.confirm.unchecked")).toBeNull();
      expect(screen.queryByText("iot.calibration.write.ambitSerialFirmware")).toBeNull();
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.write.confirm.action" }),
      );
      await waitFor(() => {
        expect(reportSpy.called).toBe(true);
      });
      expect(reportSpy.body).not.toHaveProperty("reportedSerial");
    });

    it("writes a unit that reports the device's serial, and sends that serial", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      const { reportSpy } = mountWrite();
      renderWizard();

      await approveCapture();

      expect(await screen.findByText("iot.calibration.write.unitReports")).toHaveTextContent(
        "a4cf12aa93b0",
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.action" }),
      );
      expect(screen.queryByText("iot.calibration.write.confirm.unchecked")).toBeNull();
      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.write.confirm.action" }),
      );

      await waitFor(() => {
        expect(reportSpy.called).toBe(true);
      });
      expect(reportSpy.body).toMatchObject({ reportedSerial: "a4cf12aa93b0" });
    });

    describe("a MiniPAR, which reports its serial when it connects", () => {
      it("writes the unit whose MAC is the device's, with no warning, and sends that serial", async () => {
        await connectMiniPar([420, 150, 8.33], SERIAL);
        const { reportSpy } = mountWrite();
        renderWizard();

        await approveCapture();

        expect(await screen.findByText("iot.calibration.write.unitReports")).toHaveTextContent(
          SERIAL,
        );
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.write.action" }),
        );
        expect(await screen.findByText("iot.calibration.write.confirm.title")).toBeInTheDocument();
        expect(screen.queryByText("iot.calibration.write.confirm.unchecked")).toBeNull();
        expect(screen.queryByText("iot.calibration.write.confirm.unanswered")).toBeNull();
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.write.confirm.action" }),
        );

        await waitFor(() => {
          expect(reportSpy.called).toBe(true);
        });
        expect(reportSpy.body).toMatchObject({ reportedSerial: SERIAL });
      });

      it("refuses a unit with another MAC, naming both serials", async () => {
        await connectMiniPar([420, 150, 8.33], SERIAL);
        mountWrite();
        const view = render(
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="minipar"
            serialNumber={SERIAL}
            onClose={vi.fn()}
          />,
        );

        await approveCapture();
        await screen.findByRole("button", { name: "iot.calibration.write.action" });
        await connectMiniPar([], OTHER_SERIAL);
        view.rerender(
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="minipar"
            serialNumber={SERIAL}
            onClose={vi.fn()}
          />,
        );

        expect(await screen.findByText("iot.calibration.write.wrongUnit")).toBeInTheDocument();
        expect(screen.getByText(OTHER_SERIAL)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "iot.calibration.write.action" })).toBeNull();
      });

      // The registered serial is not an address, so the MAC is held against nothing.
      it("writes a unit whose device was registered under a typed serial, with the unchecked warning", async () => {
        await connectMiniPar([420, 150, 8.33], "A4:CF:12:6B:3E:01");
        const { reportSpy } = mountWrite();
        render(
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="minipar"
            serialNumber="MP-07"
            onClose={vi.fn()}
          />,
        );

        await approveCapture();

        expect(await screen.findByText("iot.calibration.write.uncomparable")).toBeInTheDocument();
        expect(screen.queryByText("iot.calibration.write.wrongUnit")).toBeNull();
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.write.action" }),
        );
        expect(
          await screen.findByText("iot.calibration.write.confirm.uncomparable"),
        ).toBeInTheDocument();
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.write.confirm.action" }),
        );

        await waitFor(() => {
          expect(reportSpy.called).toBe(true);
        });
        expect(reportSpy.body).toMatchObject({ reportedSerial: "A4:CF:12:6B:3E:01" });
      });
    });

    it("offers no Write for a unit swapped in after approving, and names both serials", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      mountWrite();
      const view = render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          onClose={vi.fn()}
        />,
      );

      await approveCapture();
      await screen.findByRole("button", { name: "iot.calibration.write.action" });
      attachMiniPar([], OTHER_SERIAL);
      view.rerender(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          onClose={vi.fn()}
        />,
      );

      expect(await screen.findByText("iot.calibration.write.wrongUnit")).toBeInTheDocument();
      expect(screen.getByText(OTHER_SERIAL)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "iot.calibration.write.action" })).toBeNull();
    });

    it("runs the same check on the unit that answers Reconnect", async () => {
      attachMiniPar([], "a4cf12aa93b0");
      const applied = createDeviceCalibration({ deviceId: DEVICE_ID });
      const view = render(writeSessionWizard(applied));

      await screen.findByText("iot.calibration.connect.connected");
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await screen.findByRole("button", { name: "iot.calibration.write.action" });

      // The cable comes out, and Reconnect opens the port on another unit.
      mountConnections();
      view.rerender(writeSessionWizard(applied));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.reconnect" }),
      );
      attachMiniPar([], OTHER_SERIAL);
      view.rerender(writeSessionWizard(applied));

      expect(await screen.findByText("iot.calibration.write.wrongUnit")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "iot.calibration.write.action" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "iot.calibration.connect.disconnect" }),
      ).toBeInTheDocument();
    });

    // Asked over INFO while its port opened, which firmware answers from 1.3.0 on.
    describe("an Ambit, which names its serial only when asked", () => {
      const AMBIT_SERIAL = "34:85:18:AB:CD:EF";
      const AMBIT_CALIBRATION = createDeviceCalibration({
        deviceId: DEVICE_ID,
        blocks: { par: { coefficients: { spec: 1.19 } } },
      });

      async function attachAmbit(deviceId?: string, id = "conn-ambit-1") {
        const console = ambitWriteConsole();
        const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
        await driver.initialize(console.transport);
        mountConnections({
          connections: [
            {
              id,
              label: "Ambit",
              family: "ambit",
              identity: { family: "ambit", deviceId, raw: {} },
              driver,
            },
          ],
        });
        return console;
      }

      function ambitWriteSession() {
        return (
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="ambit"
            serialNumber="348518abcdef"
            deviceName="Ambit 07"
            writeSession={{
              calibration: AMBIT_CALIBRATION,
              definitionId: DEFINITION_ID,
              definitionVersion: 1,
            }}
            onClose={vi.fn()}
          />
        );
      }

      async function continueToWrite() {
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      }

      it("writes an Ambit that reports the device's serial and sends that serial", async () => {
        const console = await attachAmbit(AMBIT_SERIAL);
        const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
          body: { ...AMBIT_CALIBRATION, writtenToDeviceAt: "2026-09-02T09:00:00.000Z" },
        });
        render(ambitWriteSession());

        await continueToWrite();
        expect(await screen.findByText("iot.calibration.write.unitReports")).toHaveTextContent(
          AMBIT_SERIAL,
        );
        await writeToDevice();

        await waitFor(() => {
          expect(reportSpy.called).toBe(true);
        });
        expect(reportSpy.body).toMatchObject({ reportedSerial: AMBIT_SERIAL });
        expect(console.sent.some((line) => line.startsWith("set_spec"))).toBe(true);
      });

      it("refuses the unit Reconnect opened when it answered another serial", async () => {
        await attachAmbit(AMBIT_SERIAL);
        const view = render(ambitWriteSession());
        await continueToWrite();
        await screen.findByRole("button", { name: "iot.calibration.write.action" });

        // The cable comes out, and Reconnect opens the port on another unit.
        mountConnections();
        view.rerender(ambitWriteSession());
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.write.reconnect" }),
        );
        await attachAmbit(OTHER_SERIAL, "conn-ambit-2");
        view.rerender(ambitWriteSession());

        expect(await screen.findByText("iot.calibration.write.wrongUnit")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "iot.calibration.write.action" })).toBeNull();
      });

      it("says an Ambit older than firmware 1.3.0 did not report its serial, naming that firmware", async () => {
        await attachAmbit();
        render(ambitWriteSession());

        expect(await screen.findByText("iot.calibration.connect.unnamedUnit")).toBeInTheDocument();
        await continueToWrite();
        expect(
          await screen.findByText("iot.calibration.write.serialUnanswered"),
        ).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.write.ambitSerialFirmware")).toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.write.action" }));

        const dialog = await screen.findByRole("alertdialog");
        expect(
          within(dialog).getByText("iot.calibration.write.confirm.unanswered"),
        ).toBeInTheDocument();
        expect(
          within(dialog).getByText("iot.calibration.write.ambitSerialFirmware"),
        ).toBeInTheDocument();
        expect(screen.queryByText("iot.calibration.write.confirm.unchecked")).toBeNull();
      });
    });

    it("refuses a unit of another family by its family, whatever serial it reports", async () => {
      attachMiniPar([420, 150, 8.33], SERIAL);
      mountWrite();
      const view = render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          onClose={vi.fn()}
        />,
      );
      await approveCapture();
      await screen.findByRole("button", { name: "iot.calibration.write.action" });

      const ambit = new AmbitDriver();
      await ambit.initialize(ambitWriteConsole().transport);
      mountConnections({
        connections: [
          {
            id: "conn-2",
            label: "Ambit",
            family: "ambit",
            identity: { family: "ambit", raw: {} },
            driver: ambit,
          },
        ],
      });
      view.rerender(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          onClose={vi.fn()}
        />,
      );

      expect(await screen.findByText("iot.calibration.connect.wrongFamily")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.wrongUnit")).toBeNull();
      expect(screen.queryByRole("button", { name: "iot.calibration.write.action" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "iot.calibration.connect.disconnect" }),
      ).toBeInTheDocument();
    });

    // Every command before the one the closed port refused may be in the unit.
    it("puts a write the port was pulled out of on record, and writes it again once reconnected", async () => {
      const { driver } = attachMiniPar([420, 150, 8.33], SERIAL);
      const { reportSpy } = mountWrite();
      const execute = driver.execute.bind(driver);
      vi.spyOn(driver, "execute").mockImplementation(async (command, options) => {
        const result = await execute(command, options);
        if (typeof command === "string" && command.startsWith("cal_par_slope")) {
          await driver.destroy();
          mountConnections();
        }
        return result;
      });
      const wizard = (
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          onClose={vi.fn()}
        />
      );
      const view = render(wizard);
      await approveCapture();
      await writeToDevice();

      expect(await screen.findByText("iot.calibration.write.partial")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.write.failed")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.write.disconnected")).toBeInTheDocument();
      await waitFor(() => {
        expect(reportSpy.called).toBe(true);
      });
      expect(reportSpy.body).toMatchObject({ writeResults: { par: { verified: false } } });
      const sent = exchangesOf.parse(reportSpy.body).exchanges.par;
      expect(sent.map(({ command, error }) => [command, error === undefined])).toEqual([
        ["get_cal_par", true],
        ["cal_par_slope,0.96", true],
        ["cal_par_intercept,-1.08", false],
        ["cal_par_slope,1", false],
      ]);
      const cutId = writeIdOf.parse(reportSpy.body).writeId;
      expect(
        await screen.findByRole("button", { name: "iot.calibration.write.reconnect" }),
      ).toBeInTheDocument();

      attachMiniPar([], SERIAL);
      view.rerender(cloneElement(wizard));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.again" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.confirm.action" }),
      );

      expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.partial")).toBeNull();
      await waitFor(() => {
        expect(reportSpy.callCount).toBe(2);
      });
      expect(writeIdOf.parse(reportSpy.body).writeId).not.toBe(cutId);
    });

    it("offers another write, with no warning, when the first got no further than reading the unit", async () => {
      const console = attachMiniPar([420, 150, 8.33]);
      const { reportSpy } = mountWrite();
      renderWizard();
      await approveCapture();
      const refused = refuseCommands(console);
      refused.push("get_cal_par");
      await writeToDevice();

      expect(
        await screen.findByRole("button", { name: "iot.calibration.write.again" }),
      ).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.write.partial")).toBeNull();

      refused.length = 0;
      await pressWriteAgain();
      expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
      await waitFor(() => {
        expect(reportSpy.callCount).toBe(2);
      });
    });

    it("says that it writes from the click on, for a second write as for the first", async () => {
      const console = attachMiniPar([420, 150, 8.33]);
      const { applied } = mountWrite();
      renderWizard();
      await approveCapture();
      const refused = refuseCommands(console);
      refused.push("get_cal_par");

      const firstRead = Promise.withResolvers<void>();
      server.mount(contract.iot.getRunDeviceCalibration, {
        body: applied,
        unblock: firstRead.promise,
      });
      await writeToDevice();
      expect(
        await screen.findByRole("button", { name: "iot.calibration.write.writing" }),
      ).toBeDisabled();
      firstRead.resolve();
      await screen.findByRole("button", { name: "iot.calibration.write.again" });

      const secondRead = Promise.withResolvers<void>();
      server.mount(contract.iot.getRunDeviceCalibration, {
        body: applied,
        unblock: secondRead.promise,
      });
      refused.length = 0;
      await pressWriteAgain();
      expect(
        await screen.findByRole("button", { name: "iot.calibration.write.writing" }),
      ).toBeDisabled();
      expect(screen.queryByRole("button", { name: "iot.calibration.done.close" })).toBeNull();
      secondRead.resolve();

      expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeEnabled();
      });
    });

    it.each([
      { unit: "gone from its port", isBackBefore: false },
      { unit: "back on a new connection", isBackBefore: true },
    ])(
      "sends and records nothing for a unit $unit by the time the calibration was read",
      async ({ isBackBefore }) => {
        const confirmed = attachMiniPar([420, 150, 8.33]);
        const { applied, reportSpy } = mountWrite(PAR_AND_SPEC);
        const onClose = vi.fn();
        const wizard = () => (
          <CalibrationWizard
            deviceId={DEVICE_ID}
            family="minipar"
            serialNumber={SERIAL}
            onClose={onClose}
          />
        );
        const view = render(wizard());
        await approveCapture();
        await screen.findByRole("button", { name: "iot.calibration.write.action" });
        const sentBefore = confirmed.sent.length;
        const read = Promise.withResolvers<void>();
        server.mount(contract.iot.getRunDeviceCalibration, {
          body: { ...applied, blockSupersededAt: { par: REPLACED_AT, spec: null } },
          unblock: read.promise,
        });
        await writeToDevice();
        await screen.findByRole("button", { name: "iot.calibration.write.writing" });

        function plugInAgain() {
          const console = attachMiniPar([420, 150, 8.33]);
          view.rerender(wizard());
          return console;
        }
        await confirmed.driver.destroy();
        mountConnections();
        view.rerender(wizard());
        const early = isBackBefore ? plugInAgain() : null;
        read.resolve();
        await screen.findByText("iot.calibration.write.replaced");
        const unit = early ?? plugInAgain();

        expect(
          await screen.findByRole("button", { name: "iot.calibration.write.action" }),
        ).toBeEnabled();
        expect(screen.getAllByText("iot.calibration.write.disconnected")).toHaveLength(1);
        expect(confirmed.sent).toHaveLength(sentBefore);
        expect(unit.sent.some((line) => /^(set_spec_coeff|cal_par)/.test(line))).toBe(false);
        expect(reportSpy.called).toBe(false);
      },
    );

    it("still warns of what the first write left when the second got no further than reading the unit", async () => {
      const console = attachMiniPar([420, 150, 8.33]);
      const { reportSpy } = mountWrite();
      renderWizard();
      await approveCapture();
      const refused = refuseCommands(console);
      refused.push("cal_par_intercept");
      await writeToDevice();
      expect(await screen.findByText("iot.calibration.write.partial")).toBeInTheDocument();

      refused.push("get_cal_par");
      await pressWriteAgain();
      await waitFor(() => {
        expect(reportSpy.callCount).toBe(2);
      });
      const again = await screen.findByRole("button", { name: "iot.calibration.write.again" });

      expect(again).toBeEnabled();
      expect(screen.getByText("iot.calibration.write.partial")).toBeInTheDocument();
    });

    // Sent again, the block without a writer would still not go, and the verified one would twice.
    it("offers no second write when all that is left unverified is a block it cannot write", async () => {
      attachMiniPar([420, 150, 8.33], SERIAL);
      const { reportSpy } = mountWrite({
        par: { coefficients: { slope: 0.96, intercept: -1.08 } },
        led: { coefficients: { actinic: 1.2 } },
      });
      renderWizard();
      await approveCapture();
      await writeToDevice();

      await waitFor(() => {
        expect(reportSpy.body).toMatchObject({
          writeResults: { par: { verified: true }, led: { verified: false } },
        });
      });
      expect(await screen.findByText("iot.calibration.write.failed")).toBeInTheDocument();
      expect(
        await screen.findByRole("button", { name: "iot.calibration.done.close" }),
      ).toBeEnabled();
      expect(screen.queryByRole("button", { name: "iot.calibration.write.again" })).toBeNull();
      expect(screen.queryByText("iot.calibration.write.partial")).toBeNull();
    });

    it("keeps Continue disabled in a session opened to write while another unit is on the port", async () => {
      attachMiniPar([], OTHER_SERIAL);
      render(writeSessionWizard(createDeviceCalibration({ deviceId: DEVICE_ID })));

      expect(await screen.findByText("iot.calibration.write.wrongUnit")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.connect.wrongUnit")).toBeNull();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });
  });

  describe("a procedure that writes the device's name", () => {
    function renderNamingWizard(deviceName: string | null) {
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          deviceName={deviceName}
          presetDefinitionId={DEFINITION_ID}
          onClose={vi.fn()}
        />,
      );
    }

    function mountRun() {
      return server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
      });
    }

    async function startRun() {
      await screen.findByText("iot.calibration.connect.connected");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
    }

    beforeEach(() => {
      mountProcedure(namingDefinition("minipar"));
    });

    it("writes the record's name once the operator confirms it over the unit's own, and records both", async () => {
      const console = attachMiniPar([]);
      const createSpy = mountRun();
      renderNamingWizard("Greenhouse PAR 7");

      await startRun();

      expect(await screen.findByText("iot.calibration.prompt.confirmName")).toBeInTheDocument();
      expect(screen.getByText("Bench-7")).toBeInTheDocument();
      expect(screen.getByText("Greenhouse PAR 7")).toBeInTheDocument();
      expect(console.sent).toEqual([...ON_CONNECT, "get_name"]);

      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.prompt.writeName" }),
      );

      await waitFor(() => expect(createSpy.called).toBe(true));
      expect(createSpy.body).toMatchObject({
        payload: { unit_name: [{ name: "Greenhouse PAR 7" }] },
        unitName: { before: "Bench-7", after: "Greenhouse PAR 7" },
      });
      expect(console.sent).toEqual([
        ...ON_CONNECT,
        "get_name",
        "set_name,Greenhouse PAR 7",
        "get_name",
      ]);
    });

    it("ends the run without writing when the operator cancels the name", async () => {
      const console = attachMiniPar([]);
      const createSpy = mountRun();
      renderNamingWizard("Greenhouse PAR 7");

      await startRun();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.cancelName" }),
      );

      expect(await screen.findByText("iot.calibration.capture.aborted")).toBeInTheDocument();
      expect(console.sent).toEqual([...ON_CONNECT, "get_name"]);
      expect(createSpy.called).toBe(false);
    });

    it("fails the step with both names when the unit reads back another", async () => {
      const console = miniparConsole([], { keepName: (name) => name.slice(0, 10) });
      const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
      driver.initialize(console.transport);
      mountConnections({
        connections: [
          {
            id: "conn-1",
            label: "MiniPAR",
            family: "minipar",
            identity: { family: "minipar", raw: {} },
            driver,
          },
        ],
      });
      const createSpy = mountRun();
      renderNamingWizard("Greenhouse PAR 7");

      await startRun();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.writeName" }),
      );

      expect(
        await screen.findByText("errors.reason.UNIT_NAME_MISMATCH:Greenhouse PAR 7:Greenhouse"),
      ).toBeInTheDocument();
      expect(createSpy.called).toBe(false);
    });

    it("shows a unit that still holds the firmware's default as unnamed, and records no name before", async () => {
      const console = miniparConsole([], { storedName: "NoName" });
      const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
      driver.initialize(console.transport);
      mountConnections({
        connections: [
          {
            id: "conn-1",
            label: "MiniPAR",
            family: "minipar",
            identity: { family: "minipar", raw: {} },
            driver,
          },
        ],
      });
      const createSpy = mountRun();
      renderNamingWizard("Greenhouse PAR 7");

      await startRun();

      const question = await screen.findByText("iot.calibration.prompt.confirmName");
      const prompt = within(question.parentElement ?? question);
      expect(prompt.getByText("iot.calibration.prompt.nameNotReported")).toBeInTheDocument();
      expect(prompt.queryByText("NoName")).toBeNull();
      await userEvent.click(
        prompt.getByRole("button", { name: "iot.calibration.prompt.writeName" }),
      );

      await waitFor(() => expect(createSpy.called).toBe(true));
      expect(createSpy.body).toMatchObject({
        unitName: { before: null, after: "Greenhouse PAR 7" },
      });
    });

    // Refused before Next, so not even the unit's current name is asked for.
    it.each([
      ["no name in its record", null, "missing"],
      ["a comma in its name", "Bench,7", "comma"],
      ["a name a character over the MiniPAR's 19", "Greenhouse PAR 7 row", "tooLong"],
    ])(
      "refuses a device with %s at Connect, sends nothing, and points at its page",
      async (_case, deviceName, rule) => {
        const console = attachMiniPar([]);
        renderNamingWizard(deviceName);

        expect(
          await screen.findByText(`iot.calibration.connect.name.${rule}`, { exact: false }),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("link", { name: "iot.calibration.connect.name.openDevice" }),
        ).toHaveAttribute("href", `/en-US/platform/devices/${DEVICE_ID}`);
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(console.sent).toEqual(ON_CONNECT);
      },
    );

    it("takes a name at the MiniPAR's 19 characters", async () => {
      attachMiniPar([]);
      renderNamingWizard("Greenhouse PAR 7 ro");

      await screen.findByText("iot.calibration.connect.connected");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      expect(
        screen.queryByRole("link", { name: "iot.calibration.connect.name.openDevice" }),
      ).toBeNull();
    });
  });

  // A sitting binds the rig once and passes many units through it, so it neither asks which
  // device is coming nor decides anything between them.
  describe("a sitting, with no device named up front", () => {
    const REGISTERED = createIotDevice({
      deviceType: "minipar",
      serialNumber: "A4:CF:12:AA:93:B0",
      name: "Bench MiniPAR",
    });

    function renderSitting() {
      render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
    }

    async function chooseProcedure() {
      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
    }

    /** Each new unit becomes a device of its own; until then it may be one of `uncomparable`. */
    function mountRegistrations(uncomparable: IotDevice[]) {
      const devices: IotDevice[] = [];
      server.mount(contract.iot.lookupIotDevice, {
        body: (call: SpyCall) => ({
          device:
            devices.find((device) =>
              serialsMatch(call.query.serialNumber, device.serialNumber, "minipar"),
            ) ?? null,
          uncomparable,
        }),
      });
      return server.mount(contract.iot.registerIotDevice, {
        status: 201,
        body: (call: SpyCall) => {
          const { name, serialNumber } = z
            .object({ name: z.string(), serialNumber: z.string() })
            .parse(call.body);
          const device = createIotDevice({ deviceType: "minipar", serialNumber, name });
          devices.push(device);
          return device;
        },
      });
    }

    /** Sends the Register dialog as it opens, which is under the name given here. */
    async function registerByHand(name: string) {
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.register" }),
      );
      expect(screen.getByLabelText("iot.devices.dialog.nameLabel")).toHaveValue(name);
      await userEvent.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));
    }

    /** A MiniPAR names no unit, so the operator names it from the fleet before its run. */
    async function recordNamedUnit() {
      await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await screen.findByText("iot.calibration.sitting.recorded");
    }

    beforeEach(() => {
      server.mount(contract.iot.listIotDevices, { body: [REGISTERED] });
      server.mount(contract.iot.lookupIotDevice, {
        body: (call: SpyCall) => ({
          device: serialsMatch(call.query.serialNumber, REGISTERED.serialNumber, "minipar")
            ? REGISTERED
            : null,
        }),
      });
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
      });
    });

    it("records the unit the port named and stops short of deciding anything", async () => {
      const device = attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();

      expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();
      // A sitting's Review compares with the platform's record alone, so it never asks the unit.
      expect(device.sent).not.toContain("get_cal_par");
    });

    // The lookup found the device, and the server still holds the unit to it.
    it("sends the serial the unit reported with a run on the device the lookup found", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      const createRun = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
      });
      renderSitting();

      await captureThreePoints();

      await waitFor(() => {
        expect(createRun.params.deviceId).toBe(REGISTERED.id);
      });
      expect(createRun.body).toMatchObject({ reportedSerial: "a4cf12aa93b0" });
    });

    it("measures the next unit, and records it under the same sitting", async () => {
      attachMiniPar([420, 150, 8.33, 420, 150, 8.33]);
      const createRun = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
      });
      renderSitting();

      await chooseProcedure();
      await recordNamedUnit();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
      );
      await recordNamedUnit();

      await waitFor(() => {
        expect(createRun.callCount).toBe(2);
      });
      const [first, second] = createRun.calls.map((call) => sittingOf.parse(call.body).sittingId);
      expect(first).toEqual(expect.any(String));
      expect(second).toBe(first);
    });

    it("names its runs by the sitting, and the next sitting by another", async () => {
      attachMiniPar([420, 150, 8.33]);
      const createRun = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
      });
      const view = render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
      await chooseProcedure();
      await recordNamedUnit();
      view.unmount();

      attachMiniPar([420, 150, 8.33]);
      renderSitting();
      await chooseProcedure();
      await recordNamedUnit();

      await waitFor(() => {
        expect(createRun.callCount).toBe(2);
      });
      const [first, next] = createRun.calls.map((call) => sittingOf.parse(call.body).sittingId);
      expect(first).toEqual(expect.any(String));
      expect(next).toEqual(expect.any(String));
      expect(next).not.toBe(first);
    });

    describe("each unit's steps", () => {
      function failedRun(message: string) {
        return { defined: false, code: "BAD_REQUEST", status: 400, message, data: {} };
      }

      it("lists a unit the platform knew as registered before the sitting, and recorded", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        renderSitting();

        await captureThreePoints();
        await screen.findByText("iot.calibration.sitting.recorded");

        expect(
          screen.getByText("iot.calibration.sitting.step.registered.already"),
        ).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.sitting.step.recorded.done")).toBeInTheDocument();
      });

      it("keeps a unit whose run the platform refused, with its reason, and takes the next", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.createCalibrationRun, {
          status: 400,
          body: failedRun("The sandbox is unavailable"),
        });
        renderSitting();

        await captureThreePoints();
        await screen.findByText("iot.calibration.capture.submitFailed");
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );

        expect(await screen.findByText("iot.calibration.connect.connected")).toBeInTheDocument();
        expect(
          screen.getByText("iot.calibration.sitting.step.recorded.failed"),
        ).toBeInTheDocument();
        expect(screen.getByText("The sandbox is unavailable")).toBeInTheDocument();
        // A unit that recorded nothing is not a run to review.
        expect(screen.getByText("iot.calibration.sitting.recordedOf")).toBeInTheDocument();
      });

      describe("whose run the server recorded without a fit", () => {
        const UNFITTED = createCalibrationRun({
          deviceId: REGISTERED.id,
          definitionId: DEFINITION_ID,
          status: "compute_failed",
          blocks: null,
          errorMessage: "slope: division by zero",
        });

        async function recordUnfitted() {
          attachMiniPar([420, 150, 8.33, 420, 150, 8.33], "a4cf12aa93b0");
          server.mount(contract.iot.createCalibrationRun, { status: 201, body: UNFITTED });
          renderSitting();
          await captureThreePoints();
          await screen.findByText("iot.calibration.sitting.fitFailed");
        }

        it("says why on the step and the row, and measures the same unit again until it fits", async () => {
          await recordUnfitted();

          expect(screen.queryByText("iot.calibration.sitting.recorded")).toBeNull();
          expect(screen.queryByText("iot.calibration.sitting.step.recorded.done")).toBeNull();
          expect(
            screen.getByText("iot.calibration.sitting.step.recorded.fitFailed"),
          ).toBeInTheDocument();
          expect(screen.getAllByText("slope: division by zero")).toHaveLength(2);
          expect(screen.queryByRole("button", { name: /sitting\.review/ })).toBeNull();

          const createRun = server.mount(contract.iot.createCalibrationRun, {
            status: 201,
            body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
          });
          await pressRetry();
          await answerThreePoints();

          expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
          expect(createRun.params.deviceId).toBe(REGISTERED.id);
          expect(
            screen.getByText("iot.calibration.sitting.step.recorded.done"),
          ).toBeInTheDocument();
          expect(screen.queryByText("slope: division by zero")).toBeNull();
          expect(
            screen.getByRole("button", { name: "iot.calibration.sitting.review:1" }),
          ).toBeInTheDocument();
        });

        it("goes on to the next unit, and still reads as failed in the review at the end", async () => {
          await recordUnfitted();
          server.mount(contract.iot.createCalibrationRun, {
            status: 201,
            body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
          });
          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
          );
          await pressNext();
          await answerThreePoints();
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.sitting.review:1" }),
          );

          await screen.findByRole("button", { name: "iot.calibration.review.approve" });
          expect(
            screen.getByText("iot.calibration.sitting.step.recorded.fitFailed"),
          ).toBeInTheDocument();
          expect(screen.getByText("slope: division by zero")).toBeInTheDocument();
          expect(
            screen.getByText("iot.calibration.sitting.step.recorded.done"),
          ).toBeInTheDocument();
        });
      });

      it("records an unplugged unit's readings again on its device and its row", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.createCalibrationRun, { status: 500 });
        const onClose = vi.fn();
        const { rerender } = render(<CalibrationWizard family="minipar" onClose={onClose} />);
        await captureThreePoints();
        await screen.findByText("iot.calibration.capture.submitFailed");

        mountConnections();
        rerender(<CalibrationWizard family="minipar" onClose={onClose} />);
        await screen.findByText("iot.calibration.rail.deviceWaiting");
        const createRun = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
        });
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
        );

        expect(
          await screen.findByText("iot.calibration.sitting.step.recorded.done"),
        ).toBeInTheDocument();
        expect(screen.getByText("Bench MiniPAR")).toBeInTheDocument();
        expect(createRun.params.deviceId).toBe(REGISTERED.id);
        expect(createRun.body).toMatchObject({ reportedSerial: "a4cf12aa93b0" });
      });

      it("keeps a unit whose capture broke off, with why, and takes the next", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        const createRun = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
        });
        renderSitting();

        await chooseProcedure();
        await screen.findByText("iot.calibration.connect.connected");
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.prompt.decline" }),
        );
        await screen.findByText("iot.calibration.capture.aborted");
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );

        expect(await screen.findByText("iot.calibration.connect.connected")).toBeInTheDocument();
        expect(
          screen.getByText("iot.calibration.sitting.step.recorded.failed"),
        ).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.capture.aborted")).toBeInTheDocument();
        expect(createRun.called).toBe(false);
      });

      describe("whose cable was pulled during the capture", () => {
        const NEXT = createIotDevice({
          deviceType: "minipar",
          serialNumber: "A4:CF:12:6B:3E:01",
          name: "Next MiniPAR",
        });

        beforeEach(() => {
          server.mount(contract.iot.lookupIotDevice, {
            body: (call: SpyCall) => ({
              device:
                [REGISTERED, NEXT].find(({ serialNumber }) =>
                  serialsMatch(call.query.serialNumber, serialNumber, "minipar"),
                ) ?? null,
            }),
          });
        });

        /** Leaves the capture step with its unit off the port, and plugs in what a test puts back. */
        async function pullDuringCapture(serial?: string) {
          attachMiniPar([420, 150, 8.33], serial);
          const onClose = vi.fn();
          const { rerender } = render(<CalibrationWizard family="minipar" onClose={onClose} />);
          await chooseProcedure();
          if (serial === undefined) {
            await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
          }
          await pressNext();
          await screen.findByRole("button", { name: "iot.calibration.capture.stop" });

          const connections = mountConnections();
          rerender(<CalibrationWizard family="minipar" onClose={onClose} />);
          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.capture.stop" }),
          );
          const reconnect = await screen.findByRole("button", {
            name: "iot.calibration.write.reconnect",
          });

          function plugIn(backSerial?: string) {
            attachMiniPar([420, 150, 8.33], backSerial);
            rerender(<CalibrationWizard family="minipar" onClose={onClose} />);
          }
          return { connections, reconnect, plugIn };
        }

        it("names the unit on its row when the sitting goes on to the next one", async () => {
          await pullDuringCapture("a4cf12aa93b0");
          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
          );

          expect(
            await screen.findByText("iot.calibration.sitting.step.recorded.failed"),
          ).toBeInTheDocument();
          expect(screen.getByText("Bench MiniPAR")).toBeInTheDocument();
        });

        it("offers Reconnect, and Run again once the same unit answers", async () => {
          const { connections, reconnect, plugIn } = await pullDuringCapture("a4cf12aa93b0");
          expect(
            screen.queryByRole("button", { name: "iot.calibration.capture.retry" }),
          ).toBeNull();
          await userEvent.click(reconnect);
          expect(connections.connect).toHaveBeenCalledWith("serial");

          plugIn("a4cf12aa93b0");
          await waitFor(() => {
            expect(
              screen.getByRole("button", { name: "iot.calibration.capture.retry" }),
            ).toBeEnabled();
          });
          expect(
            screen.queryByRole("button", { name: "iot.calibration.write.reconnect" }),
          ).toBeNull();
          await pressRetry();
          await answerThreePoints();

          expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
          expect(
            screen.getByText("iot.calibration.sitting.step.recorded.done"),
          ).toBeInTheDocument();
          expect(screen.queryByText("iot.calibration.sitting.step.recorded.failed")).toBeNull();
        });

        it("gives another unit a turn of its own from the Connect step, and keeps the first one's failure", async () => {
          const createRun = server.mount(contract.iot.createCalibrationRun, {
            status: 201,
            body: createCalibrationRun({ deviceId: NEXT.id, definitionId: DEFINITION_ID }),
          });
          const { plugIn } = await pullDuringCapture("a4cf12aa93b0");
          plugIn("a4cf126b3e01");

          expect(await screen.findByText("iot.calibration.connect.connected")).toBeInTheDocument();
          expect(
            await screen.findByText("iot.calibration.sitting.step.recorded.failed"),
          ).toBeInTheDocument();
          expect(screen.getByText("iot.calibration.capture.stopped")).toBeInTheDocument();
          await pressNext();
          await answerThreePoints();

          expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
          expect(createRun.params.deviceId).toBe(NEXT.id);
          expect(
            screen.getByText("iot.calibration.sitting.step.recorded.failed"),
          ).toBeInTheDocument();
          expect(
            screen.getByText("iot.calibration.sitting.step.recorded.done"),
          ).toBeInTheDocument();
        });

        it("asks again which device a unit is that reports no serial", async () => {
          const { plugIn } = await pullDuringCapture();
          plugIn();

          expect(await screen.findByRole("radio", { name: /Bench MiniPAR/ })).not.toBeChecked();
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        });
      });

      it("reviews a run beside its own device's coefficients, not those of the unit on the port by then", async () => {
        const next = createIotDevice({
          deviceType: "minipar",
          serialNumber: "A4:CF:12:6B:3E:01",
        });
        const lookup = server.mount(contract.iot.lookupIotDevice, {
          body: (call: SpyCall) => ({
            device: [REGISTERED, next].find(({ serialNumber }) =>
              serialsMatch(call.query.serialNumber, serialNumber, "minipar"),
            ),
          }),
        });
        server.mount(contract.iot.getActiveDeviceCalibration, {
          body: (call: SpyCall) => {
            const slope = call.params.deviceId === REGISTERED.id ? 0.91 : 0.55;
            const par = createActiveCalibrationBlock({ coefficients: { slope, intercept: -0.5 } });
            return createActiveDeviceCalibration({ blocks: { par } });
          },
        });
        server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
        });
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        const view = render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
        await captureThreePoints();
        await screen.findByText("iot.calibration.sitting.recorded");

        attachMiniPar([], "a4cf126b3e01");
        view.rerender(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
        await waitFor(() => {
          expect(lookup.calls.at(-1)?.query).toMatchObject({ serialNumber: "a4cf126b3e01" });
        });
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.review:1" }),
        );

        expect(await screen.findByText("0.91")).toBeInTheDocument();
        expect(screen.queryByText("0.55")).toBeNull();
      });

      it("marks the reviewed unit written once the write to it is confirmed", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        const applied = createDeviceCalibration({ deviceId: REGISTERED.id });
        server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
        server.mount(contract.iot.reportDeviceCalibrationWrite, {
          body: { ...applied, writtenToDeviceAt: "2026-09-01T10:06:00.000Z" },
        });
        renderSitting();

        await captureThreePoints();
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.sitting.review:1" }),
        );
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
        );
        expect(screen.queryByText("iot.calibration.sitting.step.written.done")).toBeNull();
        await writeToDevice();

        expect(
          await screen.findByText("iot.calibration.sitting.step.written.done"),
        ).toBeInTheDocument();
      });

      /** Approves the recorded unit's run and opens its write, with the platform taking the report. */
      async function reviewForWrite(overrides: Partial<DeviceCalibration> = {}) {
        const applied = createDeviceCalibration({ deviceId: REGISTERED.id, ...overrides });
        server.mount(contract.iot.approveCalibrationRun, { status: 201, body: applied });
        renderSitting();

        await captureThreePoints();
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.sitting.review:1" }),
        );
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
        );
        return applied;
      }

      function breakOn(console: { transport: ITransportAdapter }, command: string) {
        const { send } = console.transport;
        console.transport.send = (payload) =>
          payload.startsWith(command)
            ? Promise.reject(new Error("The device stopped answering"))
            : send(payload);
      }

      it("marks the reviewed unit not written when a block does not read back", async () => {
        const console = attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.reportDeviceCalibrationWrite, {
          body: createDeviceCalibration({ deviceId: REGISTERED.id }),
        });
        await reviewForWrite();
        breakOn(console, "cal_par_intercept");
        await writeToDevice();

        expect(
          await screen.findByText("iot.calibration.sitting.step.written.failed"),
        ).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.sitting.notVerified")).toBeInTheDocument();
      });

      describe("with one of its blocks replaced and the other not verified", () => {
        async function writeBoth() {
          const console = attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
          const applied = await reviewForWrite({ blocks: PAR_AND_SPEC });
          breakOn(console, "set_spec_coeff,1");
          return { ...applied, blockSupersededAt: { par: REPLACED_AT, spec: null } };
        }

        it("says both on the unit's row", async () => {
          const answer = await writeBoth();
          server.mount(contract.iot.reportDeviceCalibrationWrite, { body: answer });
          await writeToDevice();

          expect(
            await screen.findByText(
              "iot.calibration.sitting.notVerified iot.calibration.write.replacedSince:1:par",
            ),
          ).toBeInTheDocument();
        });

        it("keeps both on the unit's row when a second write goes unrecorded", async () => {
          const answer = await writeBoth();
          server.mount(contract.iot.reportDeviceCalibrationWrite, { body: answer });
          await writeToDevice();
          await screen.findByRole("button", { name: "iot.calibration.write.again" });

          server.mount(contract.iot.getRunDeviceCalibration, { body: answer });
          server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.write.again" }),
          );
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.write.confirm.action" }),
          );

          expect(
            await screen.findByText(
              "iot.calibration.sitting.notVerified iot.calibration.write.replacedSince:1:par iot.calibration.write.reportFailed",
              { exact: false },
            ),
          ).toBeInTheDocument();
        });
      });

      it("marks the reviewed unit not written when its port was lost before the write", async () => {
        const unit = attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.reportDeviceCalibrationWrite, {
          body: createDeviceCalibration({ deviceId: REGISTERED.id }),
        });
        await reviewForWrite();
        await unit.driver.destroy();
        await writeToDevice();

        expect(
          await screen.findByText("iot.calibration.sitting.step.written.failed"),
        ).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.sitting.notVerified")).toBeInTheDocument();
      });

      it("does not say on the unit's row that a write that sent nothing is on the unit", async () => {
        const console = attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
        await reviewForWrite();
        breakOn(console, "get_cal_par");
        await writeToDevice();

        expect(
          await screen.findByText(
            "iot.calibration.sitting.notVerified iot.calibration.write.attemptUnrecorded",
            { exact: false },
          ),
        ).toBeInTheDocument();
      });

      it("marks the reviewed unit not written when the platform refuses its report", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.reportDeviceCalibrationWrite, {
          status: 400,
          body: failedRun("The write could not be recorded"),
        });
        await reviewForWrite();
        await writeToDevice();

        expect(
          await screen.findByText("iot.calibration.sitting.step.written.failed"),
        ).toBeInTheDocument();
      });

      it("counts on Review only the units it recorded", async () => {
        attachMiniPar([420, 150, 8.33, 420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.createCalibrationRun, {
          status: 400,
          body: failedRun("The sandbox is unavailable"),
        });
        renderSitting();
        await captureThreePoints();
        await screen.findByText("iot.calibration.capture.submitFailed");

        server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
        });
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );
        await screen.findByText("iot.calibration.connect.connected");
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await answerThreePoints();

        expect(
          await screen.findByRole("button", { name: "iot.calibration.sitting.review:1" }),
        ).toBeInTheDocument();
      });

      it("notes no capture failure for a later unit that never reached capture", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.registerIotDevice, {
          status: 400,
          body: failedRun("Registration is closed"),
        });
        renderSitting();
        await chooseProcedure();
        await screen.findByText("iot.calibration.connect.connected");
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.prompt.decline" }),
        );
        await screen.findByText("iot.calibration.capture.aborted");

        attachMiniPar([420, 150, 8.33], "112233445566");
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );
        await screen.findByText("iot.calibration.sitting.registerFailed");
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );

        await waitFor(() => {
          expect(screen.queryByText("iot.calibration.sitting.registerFailed")).toBeNull();
        });
        expect(screen.getAllByText("iot.calibration.sitting.step.recorded.failed")).toHaveLength(1);
      });
    });

    it("keeps the sitting's tally so a unit is not run twice", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();
      await screen.findByText("iot.calibration.sitting.recorded");

      expect(screen.getByText("Bench MiniPAR")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.sitting.recordedOf")).toBeInTheDocument();
    });

    it("returns to the port for the next unit, resting the bench rather than closing it", async () => {
      const console = miniparConsole([420, 150, 8.33]);
      const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
      driver.initialize(console.transport);
      const connections = mountConnections({
        connections: [
          {
            id: "conn-1",
            label: "MiniPAR",
            family: "minipar",
            identity: { family: "minipar", deviceId: "a4cf12aa93b0", raw: {} },
            driver,
          },
        ],
      });
      renderSitting();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
      );

      await waitFor(() => {
        expect(connections.disconnectAll).toHaveBeenCalled();
      });
      // The tally outlives the unit: the rig and the sitting are still standing.
      expect(await screen.findByText("iot.calibration.sitting.thisSitting")).toBeInTheDocument();
    });

    it("takes one turn for a double click on Next unit, and names the unit until its port has closed", async () => {
      const { connections } = attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      const closed = Promise.withResolvers<void>();
      vi.mocked(connections.disconnectAll).mockReturnValue(closed.promise);
      renderSitting();
      await captureThreePoints();
      await screen.findByText("iot.calibration.sitting.recorded");

      const next = screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" });
      await userEvent.dblClick(next);

      expect(connections.disconnectAll).toHaveBeenCalledTimes(1);
      expect(next).toBeDisabled();
      expect(screen.getByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
      closed.resolve();

      expect(await screen.findByPlaceholderText("MiniPAR 02")).toBeInTheDocument();
    });

    it("measures the next unit as it did the first", async () => {
      const console = attachMiniPar([420, 150, 8.33, 410, 140, 8.1], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.cta.next" }),
      );
      await answerThreePoints();

      expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
      expect(console.sent).toHaveLength(6);
    });

    describe("asks again which version the next unit runs", () => {
      async function measureAndTakeTheNext() {
        await captureThreePoints();
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );
        await pressNext();
        await answerThreePoints();
        await screen.findByText("iot.calibration.sitting.recorded");
      }

      /** The version of each run recorded, with the version route answering as given after the first. */
      function versionsRecorded(answer: { status: number; body?: unknown }) {
        const recorded: unknown[] = [];
        server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: (call: SpyCall) => {
            recorded.push(call.body);
            answerVersion(answer);
            return createCalibrationRun({
              deviceId: REGISTERED.id,
              definitionId: DEFINITION_ID,
            });
          },
        });
        return recorded;
      }

      const askedAgain = vi.fn();

      function answerVersion({ status, body }: { status: number; body?: unknown }) {
        server.use(
          http.get(`${API_URL}/api/v1/calibration-definitions/:definitionId/version`, () => {
            askedAgain();
            return HttpResponse.json(body ?? { message: "Not now" }, { status });
          }),
        );
      }

      it("runs a version released since the unit before", async () => {
        attachMiniPar([420, 150, 8.33, 410, 140, 8.1], "a4cf12aa93b0");
        const recorded = versionsRecorded({ status: 200, body: releasedAs(DEFINITION, 2) });
        renderSitting();

        await measureAndTakeTheNext();

        expect(recorded).toMatchObject([{ definitionVersion: 1 }, { definitionVersion: 2 }]);
      });

      it("goes on with the version before when the server cannot answer", async () => {
        attachMiniPar([420, 150, 8.33, 410, 140, 8.1], "a4cf12aa93b0");
        const recorded = versionsRecorded({ status: 503 });
        renderSitting();

        await measureAndTakeTheNext();

        expect(askedAgain).toHaveBeenCalled();
        expect(recorded).toMatchObject([{ definitionVersion: 1 }, { definitionVersion: 1 }]);
      });
    });

    it("offers the sitting's runs for review once at least one is recorded", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.review:1" }),
      );

      expect(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      ).toBeInTheDocument();
    });

    // A bench works on devices the operator never opened, so the end says where the run went.
    it("points at the device a finished run is kept on", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      server.mount(contract.iot.rejectCalibrationRun, {
        body: createCalibrationRun({ status: "rejected" }),
      });
      renderSitting();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.review:1" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.reject" }),
      );

      expect(await screen.findByText(/iot\.calibration\.done\.keptOnDevice/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "iot.calibration.done.openDevice" })).toHaveAttribute(
        "href",
        `/en-US/platform/devices/${REGISTERED.id}/calibration`,
      );
    });

    // Nobody named a device, so the unit is held against the one the calibration belongs to.
    it("holds the unit on the port against the device the approved calibration belongs to", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      server.mount(contract.iot.approveCalibrationRun, {
        status: 201,
        body: createDeviceCalibration({ deviceId: REGISTERED.id }),
      });
      const view = render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.review:1" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
      );

      expect(await screen.findByText("iot.calibration.write.registeredAs")).toBeInTheDocument();
      expect(screen.getByText(REGISTERED.serialNumber)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.write.action" })).toBeEnabled();

      attachMiniPar([], "A4:CF:12:AA:93:B1");
      view.rerender(<CalibrationWizard family="minipar" onClose={vi.fn()} />);

      expect(await screen.findByText("iot.calibration.write.wrongUnit")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "iot.calibration.write.action" })).toBeNull();
    });

    // The device was typed in with other separators and case than the firmware prints.
    it("matches a MiniPAR to its device by the MAC it reports when it connects", async () => {
      const typed = createIotDevice({
        deviceType: "minipar",
        serialNumber: "aa-bb-cc-dd-ee-ff",
        name: "Typed MiniPAR",
      });
      server.mount(contract.iot.listIotDevices, { body: [typed] });
      server.mount(contract.iot.lookupIotDevice, {
        body: (call: SpyCall) => ({
          device: serialsMatch(call.query.serialNumber, typed.serialNumber, "minipar")
            ? typed
            : null,
        }),
      });
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: typed.id, definitionId: DEFINITION_ID }),
      });
      await connectMiniPar([420, 150, 8.33], "AA:BB:CC:DD:EE:FF");
      renderSitting();

      await captureThreePoints();

      expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
      expect(createSpy.params.deviceId).toBe(typed.id);
      expect(screen.queryByText("iot.calibration.sitting.whichDevice")).toBeNull();
    });

    // A unit whose firmware reports no serial is named by the operator instead.
    it("asks which device a unit is when the port cannot name it", async () => {
      attachMiniPar([420, 150, 8.33]);
      renderSitting();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(await screen.findByText("iot.calibration.sitting.whichDevice")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });

    // A unit that reports no serial is named by hand; it still counts as done.
    it("counts a unit the operator named by hand", async () => {
      attachMiniPar([420, 150, 8.33]);
      renderSitting();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();

      expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
      expect(screen.getByText("Bench MiniPAR")).toBeInTheDocument();
      expect(screen.getByText("iot.calibration.sitting.recordedOf")).toBeInTheDocument();
    });

    // The unit calls itself what another device in the fleet is named; the run still goes to
    // the device the operator chose, and takes that device's name.
    it("records the run against the device chosen, whatever name the unit holds", async () => {
      const chosen = createIotDevice({ deviceType: "minipar", name: "Greenhouse PAR 7" });
      const namesake = createIotDevice({ deviceType: "minipar", name: "Bench-7" });
      server.mount(contract.iot.listIotDevices, { body: [namesake, chosen] });
      mountDeviceDetail(chosen);
      mountProcedure(namingDefinition("minipar"));
      const createSpy = server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: chosen.id, definitionId: DEFINITION_ID }),
      });
      const console = attachMiniPar([]);
      renderSitting();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await userEvent.click(await screen.findByRole("radio", { name: /Greenhouse PAR 7/ }));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.prompt.writeName" }),
      );

      await waitFor(() => expect(createSpy.called).toBe(true));
      expect(createSpy.params.deviceId).toBe(chosen.id);
      expect(createSpy.body).toMatchObject({
        unitName: { before: "Bench-7", after: "Greenhouse PAR 7" },
      });
      expect(console.sent).toContain("set_name,Greenhouse PAR 7");
    });

    // Picking off the wrong side of the table is as easy by hand as by port, and only
    // catchable before the run.
    it("warns when the operator names a unit that already had its turn", async () => {
      attachMiniPar([420, 150, 8.33]);
      renderSitting();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
      await answerThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
      );
      expect(screen.queryByText("iot.calibration.sitting.alreadyDone")).toBeNull();

      await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));

      expect(await screen.findByText("iot.calibration.sitting.alreadyDone")).toBeInTheDocument();
    });

    describe("a unit the bench may not measure", () => {
      const NEXT = createIotDevice({
        deviceType: "minipar",
        serialNumber: "A4:CF:12:AA:93:B1",
        name: "Next MiniPAR",
      });

      function mountTray(first: Partial<IotDeviceDetail>) {
        server.mount(contract.iot.getIotDevice, {
          body: ({ params }: SpyCall) =>
            params.deviceId === REGISTERED.id
              ? createIotDeviceDetail({ ...REGISTERED, ...first })
              : createIotDeviceDetail(NEXT),
        });
        server.mount(contract.iot.lookupIotDevice, {
          body: (call: SpyCall) => ({
            device:
              [REGISTERED, NEXT].find((device) =>
                serialsMatch(call.query.serialNumber, device.serialNumber, "minipar"),
              ) ?? null,
          }),
        });
      }

      it("ends a bench reference's turn at Connect, by name, and goes on to the next unit", async () => {
        const console = attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        mountTray({ benchReferenceAt: "2026-12-01T00:00:00.000Z" });
        const view = render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
        await chooseProcedure();

        const refusal = `errors.reason.BENCH_REFERENCE:${REGISTERED.serialNumber}`;
        // Beside the unit, and on its row in the tray.
        expect(await screen.findAllByText(refusal)).toHaveLength(2);
        expect(
          screen.getByRole("link", { name: "iot.devices.flashUnit.openDevice" }),
        ).toHaveAttribute("href", `/en-US/platform/devices/${REGISTERED.id}`);
        expect(
          screen.getByText("iot.calibration.sitting.step.recorded.failed"),
        ).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(console.sent).toEqual([]);

        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b1");
        view.rerender(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
        await pressNext();
        await answerThreePoints();

        await screen.findByText("iot.calibration.sitting.recorded");
        expect(screen.getAllByText(refusal)).toHaveLength(1);
        expect(screen.getByText("Next MiniPAR")).toBeInTheDocument();
      });

      it("gives a unit swapped in after a refused one a row of its own", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        mountTray({ benchReferenceAt: "2026-12-01T00:00:00.000Z" });
        const view = render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
        await chooseProcedure();
        await screen.findByText("iot.calibration.sitting.step.recorded.failed");

        attachMiniPar([420, 150, 8.33], "a4cf12aa93b1");
        view.rerender(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
        await pressNext();
        await answerThreePoints();

        await screen.findByText("iot.calibration.sitting.recorded");
        expect(
          screen.getByText("iot.calibration.sitting.step.recorded.failed"),
        ).toBeInTheDocument();
        expect(screen.getByText("iot.calibration.sitting.step.recorded.done")).toBeInTheDocument();
      });

      // A slip of the hand names no unit, so the tray hears of a refusal only as the unit leaves.
      it("keeps no row for a bench reference named by hand until the operator moves on", async () => {
        attachMiniPar([420, 150, 8.33]);
        mountTray({ benchReferenceAt: "2026-12-01T00:00:00.000Z" });
        server.mount(contract.iot.listIotDevices, { body: [REGISTERED, NEXT] });
        renderSitting();
        await chooseProcedure();

        const refusal = `errors.reason.BENCH_REFERENCE:${REGISTERED.serialNumber}`;
        await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
        expect(await screen.findAllByText(refusal)).toHaveLength(1);
        await userEvent.click(screen.getByRole("radio", { name: /Next MiniPAR/ }));
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        expect(screen.queryByText("iot.calibration.sitting.step.recorded.failed")).toBeNull();

        await userEvent.click(screen.getByRole("radio", { name: /Bench MiniPAR/ }));
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );

        expect(
          await screen.findByText("iot.calibration.sitting.step.recorded.failed"),
        ).toBeInTheDocument();
        expect(screen.getByText(refusal)).toBeInTheDocument();
      });

      it("tells an operator with Can view so at Connect, and who can change it", async () => {
        const createRun = server.mount(contract.iot.createCalibrationRun, { status: 201 });
        const console = attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        mountTray({ capabilities: createCapabilities({ canManage: false }) });
        renderSitting();
        await chooseProcedure();

        expect(await screen.findAllByText("iot.calibration.editAccessNeeded")).toHaveLength(2);
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        ).toBeInTheDocument();
        expect(console.sent).toEqual([]);
        expect(createRun.called).toBe(false);
      });

      it("refuses a unit whose device the operator may not open, with nothing to ask again", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.getIotDevice, { status: 403, body: { message: "Forbidden" } });
        server.mount(contract.iot.lookupIotDevice, { body: { device: REGISTERED } });
        renderSitting();
        await chooseProcedure();

        expect(await screen.findAllByText("iot.calibration.editAccessNeeded")).toHaveLength(2);
        expect(screen.queryByText("iot.calibration.connect.deviceUnread")).toBeNull();
        expect(screen.queryByRole("button", { name: "iot.devices.unitLookup.retry" })).toBeNull();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        ).toBeInTheDocument();
      });

      it("says the device's record could not be read, and reads it again", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        server.mount(contract.iot.getIotDevice, { status: 500 });
        server.mount(contract.iot.lookupIotDevice, { body: { device: REGISTERED } });
        renderSitting();
        await chooseProcedure();

        expect(await screen.findByText("iot.calibration.connect.deviceUnread")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();

        mountTray({});
        await userEvent.click(screen.getByRole("button", { name: "iot.devices.unitLookup.retry" }));

        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
      });
    });

    it("says the platform could not be asked about the unit, and asks again", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      server.mount(contract.iot.lookupIotDevice, { status: 500 });
      renderSitting();
      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(await screen.findByText("iot.devices.unitLookup.failed")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();

      server.mount(contract.iot.lookupIotDevice, { body: { device: REGISTERED } });
      await userEvent.click(screen.getByRole("button", { name: "iot.devices.unitLookup.retry" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
      });
      expect(screen.queryByText("iot.devices.unitLookup.failed")).toBeNull();
    });

    describe("a unit nobody registered", () => {
      const NEW_DEVICE = createIotDevice({
        deviceType: "minipar",
        serialNumber: "FF:EE:DD:CC:BB:AA",
        name: null,
      });

      async function openConnect() {
        await userEvent.click(await screen.findByRole("radio"));
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await screen.findByText("iot.calibration.connect.connected");
      }

      function mountRegistration(uncomparable?: IotDevice[]) {
        let registered: typeof NEW_DEVICE | null = null;
        const lookup = server.mount(contract.iot.lookupIotDevice, {
          body: (call: SpyCall) => ({
            device:
              registered !== null &&
              serialsMatch(call.query.serialNumber, registered.serialNumber, "minipar")
                ? registered
                : null,
            uncomparable,
          }),
        });
        // The new device holds the name it was registered under, as the platform keeps it.
        const register = server.mount(contract.iot.registerIotDevice, {
          status: 201,
          body: (call: SpyCall) => {
            const device = { ...NEW_DEVICE, name: nameOf.parse(call.body).name ?? null };
            registered = device;
            return device;
          },
        });
        const createRun = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: NEW_DEVICE.id, definitionId: DEFINITION_ID }),
        });
        return { register, createRun, lookup };
      }

      const REFUSED = {
        defined: false,
        code: "CONFLICT",
        status: 409,
        message: "Already registered",
        data: { code: "SERIAL_ALREADY_REGISTERED", details: { serialNumber: "ffeeddccbbaa" } },
      };

      it("registers a unit the port named under its turn, with no dialog, and runs on it", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        const { register, createRun } = mountRegistration();
        renderSitting();
        await openConnect();

        await waitFor(() => {
          expect(register.body).toEqual({
            serialNumber: "ffeeddccbbaa",
            deviceType: "minipar",
            name: "MiniPAR 01",
          });
        });
        // A serial that matches nothing is never pinned on a device picked from a list.
        expect(screen.queryByText("iot.calibration.sitting.whichDevice")).toBeNull();
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.sitting.register" }),
        ).toBeNull();
        expect(vi.mocked(useRouter)().push).not.toHaveBeenCalled();

        // The unit stays on its port: the run goes ahead with no second Connect.
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        expect(screen.getByText("iot.calibration.sitting.registeredAs")).toBeInTheDocument();
        // The unit took its name, so the field shows it and changes nothing any more.
        const nameField = screen.getByLabelText("iot.calibration.sitting.prepare.nameLabel");
        expect(nameField).toBeDisabled();
        expect(nameField).toHaveValue("MiniPAR 01");
        expect(
          screen.getByText("iot.calibration.sitting.prepare.nameRegistered"),
        ).toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await answerThreePoints();

        await waitFor(() => {
          expect(createRun.params.deviceId).toBe(NEW_DEVICE.id);
        });
        expect(createRun.body).toMatchObject({ reportedSerial: "ffeeddccbbaa" });
        expect(register.callCount).toBe(1);
        expect(
          screen.getByText("iot.calibration.sitting.step.registered.done"),
        ).toBeInTheDocument();
      });

      it("says why the platform would not register a unit, and registers it again under the name typed", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        mountRegistration();
        server.mount(contract.iot.registerIotDevice, { status: 409, body: REFUSED });
        renderSitting();
        await openConnect();

        expect(
          await screen.findByText("iot.calibration.sitting.registerFailed"),
        ).toBeInTheDocument();
        expect(
          screen.getAllByText("errors.reason.SERIAL_ALREADY_REGISTERED:ffeeddccbbaa").length,
        ).toBeGreaterThan(0);
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();

        const { register } = mountRegistration();
        await userEvent.type(
          screen.getByLabelText("iot.calibration.sitting.prepare.nameLabel"),
          "Shelf 3",
        );
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.registerAgain" }),
        );

        await waitFor(() => {
          expect(register.body).toMatchObject({ serialNumber: "ffeeddccbbaa", name: "Shelf 3" });
        });
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        expect(screen.queryByText("iot.calibration.sitting.registerFailed")).toBeNull();
      });

      it("keeps a unit the platform would not register, with why, and names the next by the prefix", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        mountRegistration();
        const register = server.mount(contract.iot.registerIotDevice, {
          status: 409,
          body: REFUSED,
        });
        renderSitting();
        await openConnect();
        await screen.findByText("iot.calibration.sitting.registerFailed");

        const prefix = screen.getByLabelText("iot.calibration.sitting.prepare.prefixLabel");
        await userEvent.clear(prefix);
        await userEvent.type(prefix, "Tray");
        // Typing names no device: only the next unit met is registered under the prefix.
        expect(register.callCount).toBe(1);
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
        );

        expect(await screen.findByText("iot.calibration.connect.connected")).toBeInTheDocument();
        expect(screen.getByLabelText("iot.calibration.sitting.prepare.nameLabel")).toHaveAttribute(
          "placeholder",
          "Tray 02",
        );
        expect(
          screen.getByText("iot.calibration.sitting.step.registered.failed"),
        ).toBeInTheDocument();
        expect(
          screen.getByText("errors.reason.SERIAL_ALREADY_REGISTERED:ffeeddccbbaa"),
        ).toBeInTheDocument();
      });

      it("leaves a unit met before new units have a name for the operator to register", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        const lookupHeld = Promise.withResolvers<void>();
        server.mount(contract.iot.lookupIotDevice, {
          unblock: lookupHeld.promise,
          body: { device: null },
        });
        const register = server.mount(contract.iot.registerIotDevice, {
          status: 201,
          body: NEW_DEVICE,
        });
        renderSitting();
        await chooseProcedure();
        const prefix = await screen.findByLabelText("iot.calibration.sitting.prepare.prefixLabel");
        await userEvent.clear(prefix);
        lookupHeld.resolve();

        expect(
          await screen.findByText("iot.calibration.sitting.awaitingPrepare"),
        ).toBeInTheDocument();
        const registerUnit = screen.getByRole("button", {
          name: "iot.calibration.sitting.register",
        });
        expect(registerUnit).toBeDisabled();

        await userEvent.type(prefix, "Tray");
        expect(register.called).toBe(false);
        await userEvent.click(registerUnit);

        await waitFor(() => {
          expect(register.body).toMatchObject({ name: "Tray 01" });
        });
        expect(register.callCount).toBe(1);
      });

      /** A sitting whose port the test changes, as an operator swapping units by hand. */
      function renderSwappableSitting(queryClient = createTestQueryClient()) {
        const onClose = vi.fn();
        const { rerender } = render(<CalibrationWizard family="minipar" onClose={onClose} />, {
          queryClient,
        });
        return (serial: string | null) => {
          if (serial === null) mountConnections();
          else attachMiniPar([420, 150, 8.33], serial);
          rerender(<CalibrationWizard family="minipar" onClose={onClose} />);
        };
      }

      it("gives a unit swapped in after one registered its own turn, name and row", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        const { register } = mountRegistration();
        const plug = renderSwappableSitting();
        await openConnect();
        await waitFor(() => {
          expect(register.body).toMatchObject({ name: "MiniPAR 01" });
        });
        await screen.findByText("iot.calibration.sitting.registeredAs");

        const refused = server.mount(contract.iot.registerIotDevice, {
          status: 409,
          body: REFUSED,
        });
        plug("112233445566");

        await waitFor(() => {
          expect(refused.body).toMatchObject({ serialNumber: "112233445566", name: "MiniPAR 02" });
        });
        await screen.findByText("iot.calibration.sitting.registerFailed");
        // Nothing on the port is registered, so nothing runs against the unit taken off it.
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        expect(
          screen.getByText("iot.calibration.sitting.step.registered.done"),
        ).toBeInTheDocument();
        expect(
          screen.getByText("iot.calibration.sitting.step.registered.failed"),
        ).toBeInTheDocument();
      });

      it("keeps the row of a unit refused its registration when a known one is swapped in", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        server.mount(contract.iot.registerIotDevice, { status: 409, body: REFUSED });
        const plug = renderSwappableSitting();
        await openConnect();
        await screen.findByText("iot.calibration.sitting.registerFailed");

        plug("a4cf12aa93b0");
        await pressNext();
        await answerThreePoints();

        expect(
          await screen.findByText("iot.calibration.sitting.step.recorded.done"),
        ).toBeInTheDocument();
        expect(
          screen.getByText("iot.calibration.sitting.step.registered.failed"),
        ).toBeInTheDocument();
      });

      it("never runs a unit swapped in against the device named for the last one", async () => {
        attachMiniPar([420, 150, 8.33]);
        server.mount(contract.iot.registerIotDevice, { status: 409, body: REFUSED });
        const plug = renderSwappableSitting();
        await openConnect();
        await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();

        plug("112233445566");

        await screen.findByText("iot.calibration.sitting.registerFailed");
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      });

      // Its serial can be held against no device registered under a typed one, so the operator settles it.
      const LABELLED = createIotDevice({
        deviceType: "minipar",
        serialNumber: "MP-07",
        name: "MiniPAR 7",
      });

      it("gives a unit registered by hand after one whose capture broke off a row of its own", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        const register = mountRegistrations([LABELLED]);
        const plug = renderSwappableSitting();
        await openConnect();
        await registerByHand("MiniPAR 01");
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        await pressNext();
        await screen.findByRole("button", { name: "iot.calibration.capture.stop" });
        plug(null);
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));
        await screen.findByRole("button", { name: "iot.calibration.write.reconnect" });

        plug("112233445566");
        expect(await screen.findByPlaceholderText("MiniPAR 02")).toBeEnabled();
        expect(screen.queryByText("iot.calibration.sitting.prepare.nameRegistered")).toBeNull();
        await registerByHand("MiniPAR 02");

        await waitFor(() => {
          expect(register.callCount).toBe(2);
        });
        expect(
          await screen.findAllByText("iot.calibration.sitting.step.registered.done"),
        ).toHaveLength(2);
        const failed = screen.getByText("iot.calibration.sitting.step.recorded.failed");
        expect(failed.closest("ul")?.closest("li")).toHaveTextContent("MiniPAR 01");
      });

      it("gives a known unit plugged in while another still registers the next turn", async () => {
        const KNOWN = createIotDevice({
          deviceType: "minipar",
          serialNumber: "11:22:33:44:55:66",
          name: "Bench MiniPAR 2",
        });
        server.mount(contract.iot.listIotDevices, { body: [KNOWN] });
        server.mount(contract.iot.lookupIotDevice, {
          body: (call: SpyCall) => ({
            device: serialsMatch(call.query.serialNumber, KNOWN.serialNumber, "minipar")
              ? KNOWN
              : null,
          }),
        });
        const answered = Promise.withResolvers<void>();
        const register = server.mount(contract.iot.registerIotDevice, {
          status: 201,
          body: { ...NEW_DEVICE, name: "MiniPAR 01" },
          unblock: answered.promise,
        });
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        const plug = renderSwappableSitting();
        await openConnect();
        await waitFor(() => {
          expect(register.called).toBe(true);
        });

        plug("112233445566");
        expect(await screen.findByPlaceholderText("MiniPAR 02")).toBeEnabled();
        answered.resolve();

        expect(
          await screen.findByText("iot.calibration.sitting.step.registered.done"),
        ).toBeInTheDocument();
        await pressNext();
        await answerThreePoints();

        const recorded = await screen.findByText("iot.calibration.sitting.step.recorded.done");
        const row = recorded.closest("ul")?.closest("li");
        expect(row).toHaveTextContent("Bench MiniPAR 2");
        expect(row).not.toHaveTextContent("MiniPAR 01");
        expect(screen.getByText("MiniPAR 01")).toBeInTheDocument();
      });

      it("takes a new unit plugged in for one pulled during its capture as the next turn's", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        const { register } = mountRegistration();
        const plug = renderSwappableSitting();
        await openConnect();
        await pressNext();
        await screen.findByRole("button", { name: "iot.calibration.capture.stop" });
        plug(null);
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.capture.stop" }));
        await screen.findByRole("button", { name: "iot.calibration.write.reconnect" });

        plug("112233445566");

        await waitFor(() => {
          expect(register.body).toMatchObject({
            serialNumber: "112233445566",
            name: "MiniPAR 02",
          });
        });
        expect(await screen.findByText("iot.calibration.connect.connected")).toBeInTheDocument();
        expect(
          screen.getByText("iot.calibration.sitting.step.recorded.failed"),
        ).toBeInTheDocument();
        expect(screen.getByText("MiniPAR 01")).toBeInTheDocument();
      });

      it("registers no unit plugged in while another one's coefficients wait to be written", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        const { register, lookup } = mountRegistration();
        server.mount(contract.iot.approveCalibrationRun, {
          status: 201,
          body: createDeviceCalibration({ deviceId: NEW_DEVICE.id }),
        });
        const queryClient = createTestQueryClient();
        const plug = renderSwappableSitting(queryClient);
        await openConnect();
        await pressNext();
        await answerThreePoints();
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.sitting.review:1" }),
        );
        await userEvent.click(
          await screen.findByRole("button", { name: "iot.calibration.review.approve" }),
        );
        await screen.findByRole("button", { name: "iot.calibration.write.action" });

        plug("112233445566");

        expect(await screen.findByText("iot.calibration.write.wrongUnit")).toBeInTheDocument();
        await waitFor(() => {
          expect(lookup.calls.at(-1)?.query).toMatchObject({ serialNumber: "112233445566" });
          expect(queryClient.isFetching()).toBe(0);
        });
        expect(register.callCount).toBe(1);
      });

      it("registers a unit once, however often it is plugged back in", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        mountRegistration();
        const register = server.mount(contract.iot.registerIotDevice, {
          status: 409,
          body: REFUSED,
        });
        const plug = renderSwappableSitting();
        await openConnect();
        await screen.findByText("iot.calibration.sitting.registerFailed");

        plug(null);
        await waitFor(() => {
          expect(screen.queryByText("iot.calibration.sitting.registerFailed")).toBeNull();
        });
        plug("ffeeddccbbaa");

        expect(
          await screen.findByText("iot.calibration.sitting.registerFailed"),
        ).toBeInTheDocument();
        await act(() => Promise.resolve());
        // Met again, the unit would take the next turn and its name.
        expect(screen.getByLabelText("iot.calibration.sitting.prepare.nameLabel")).toHaveAttribute(
          "placeholder",
          "MiniPAR 01",
        );
        expect(register.callCount).toBe(1);
      });

      it("goes on with a unit it registered while the device list has not answered", async () => {
        const list = server.mount(contract.iot.listIotDevices, { delay: "infinite", body: [] });
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        const { createRun } = mountRegistration();
        renderSitting();
        await openConnect();

        expect(await screen.findByText("iot.calibration.sitting.registeredAs")).toBeInTheDocument();
        await pressNext();
        await answerThreePoints();

        await waitFor(() => {
          expect(createRun.params.deviceId).toBe(NEW_DEVICE.id);
        });
        expect(list.called).toBe(false);
      });

      // No lookup finds a MiniPAR whose registered serial is not an address, so the operator
      // can name it, and only such a MiniPAR is listed.
      it("lets the operator name a MiniPAR registered under a typed serial, beside Register", async () => {
        const typed = createIotDevice({
          deviceType: "minipar",
          serialNumber: "MP-07",
          name: "Typed MiniPAR",
        });
        const { register, createRun } = mountRegistration([typed]);
        await connectMiniPar([420, 150, 8.33], "A4:CF:12:6B:3E:01");
        renderSitting();
        await openConnect();

        expect(await screen.findByText("iot.calibration.sitting.unregistered")).toBeInTheDocument();
        expect(
          await screen.findByText(
            "iot.calibration.sitting.whichDeviceUncomparableHint:1:Typed MiniPAR (MP-07)",
          ),
        ).toBeInTheDocument();
        expect(screen.queryByRole("radio", { name: /Bench MiniPAR/ })).toBeNull();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();

        await userEvent.click(screen.getByRole("radio", { name: /Typed MiniPAR/ }));
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await answerThreePoints();

        await waitFor(() => {
          expect(createRun.params.deviceId).toBe(typed.id);
        });
        expect(createRun.body).toMatchObject({ reportedSerial: "A4:CF:12:6B:3E:01" });
        expect(register.callCount).toBe(0);
      });

      it("never offers Register for a unit a device the operator can see matches", async () => {
        attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
        renderSitting();
        await openConnect();

        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        expect(
          screen.queryByRole("button", { name: "iot.calibration.sitting.register" }),
        ).toBeNull();
      });

      describe("under a name the calibration writes onto the unit", () => {
        beforeEach(() => {
          mountProcedure(namingDefinition("minipar"));
        });

        async function openPrepare() {
          await chooseProcedure();
          return screen.findByLabelText("iot.calibration.sitting.prepare.prefixLabel");
        }

        it("says the names of new units are too long before any unit is connected", async () => {
          mountConnections();
          mountRegistration();
          renderSitting();
          const prefix = await openPrepare();

          await userEvent.clear(prefix);
          await userEvent.type(prefix, "Greenhouse bay 12");

          expect(
            await screen.findByText(
              "iot.calibration.sitting.prepare.nameTooLong:Greenhouse bay 12 01:19",
            ),
          ).toBeInTheDocument();
          expect(screen.queryByText("iot.calibration.connect.connected")).toBeNull();

          await userEvent.type(prefix, "{Backspace}");
          await waitFor(() => {
            expect(screen.queryByText(/prepare\.nameTooLong/)).toBeNull();
          });
        });

        it("says a unit's own name is one the unit cannot store", async () => {
          mountConnections();
          mountRegistration();
          renderSitting();
          await openPrepare();

          await userEvent.type(
            screen.getByLabelText("iot.calibration.sitting.prepare.nameLabel"),
            "Bay 3, left",
          );

          expect(
            await screen.findByText("iot.calibration.sitting.prepare.nameUnwritable:Bay 3, left"),
          ).toBeInTheDocument();
        });

        it("registers no unit under a name it could not store", async () => {
          mountConnections();
          const { register } = mountRegistration();
          const onClose = vi.fn();
          const { rerender } = render(<CalibrationWizard family="minipar" onClose={onClose} />);
          const prefix = await openPrepare();
          await userEvent.clear(prefix);
          await userEvent.type(prefix, "Greenhouse bay 12");

          attachMiniPar([], "ffeeddccbbaa");
          rerender(<CalibrationWizard family="minipar" onClose={onClose} />);

          expect(
            await screen.findByText("iot.calibration.sitting.awaitingPrepare"),
          ).toBeInTheDocument();
          expect(register.called).toBe(false);
        });
      });

      it("takes a long prefix for a calibration that writes no name", async () => {
        mountConnections();
        mountRegistration();
        renderSitting();
        await chooseProcedure();
        const prefix = await screen.findByLabelText("iot.calibration.sitting.prepare.prefixLabel");
        await userEvent.clear(prefix);
        await userEvent.type(prefix, "Greenhouse bay 12");

        expect(await screen.findByPlaceholderText("Greenhouse bay 12 01")).toBeInTheDocument();
        expect(screen.queryByText(/prepare\.nameTooLong/)).toBeNull();
      });

      // A MiniPAR and an Ambit report no serial yet, so the operator types it.
      it("offers Register beside the choice for a unit that names no serial", async () => {
        attachMiniPar([420, 150, 8.33]);
        const { register, createRun } = mountRegistration();
        renderSitting();
        await openConnect();

        expect(await screen.findByText("iot.calibration.sitting.whichDevice")).toBeInTheDocument();
        await userEvent.click(
          screen.getByRole("button", { name: "iot.calibration.sitting.register" }),
        );
        expect(screen.getByLabelText("iot.devices.dialog.serialLabel")).toHaveValue("");
        expect(screen.getByLabelText("iot.devices.dialog.nameLabel")).toHaveValue("MiniPAR 01");
        await userEvent.type(
          screen.getByLabelText("iot.devices.dialog.serialLabel"),
          "FF:EE:DD:CC:BB:AA",
        );
        await userEvent.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

        await waitFor(() => {
          expect(register.body).toMatchObject({
            serialNumber: "FF:EE:DD:CC:BB:AA",
            deviceType: "minipar",
          });
        });
        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await answerThreePoints();

        await waitFor(() => {
          expect(createRun.params.deviceId).toBe(NEW_DEVICE.id);
        });
        // The serial was typed, not reported, so the run claims nothing about the unit.
        expect(createRun.body).not.toHaveProperty("reportedSerial");
        expect(
          await screen.findByText("iot.calibration.sitting.step.registered.done"),
        ).toBeInTheDocument();
      });

      describe("the calibration's organization", () => {
        const ORGANIZATION_ID = "0b6c4c0e-4d0a-4f3c-9a3e-2f5d7c1b8a90";
        const PERSONAL = createMyOrganization({ id: "org-personal", isPersonal: true });
        const LAB = createMyOrganization({ id: ORGANIZATION_ID, name: "Lab A", isPersonal: false });
        const OTHER_LAB = createMyOrganization({ name: "Lab B", isPersonal: false });

        // Memberships are read for a signed-in operator only.
        beforeEach(() => {
          vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
        });

        afterEach(() => {
          vi.mocked(useSession).mockReturnValue(createUseSessionResult());
        });

        async function plugInUnit(
          memberships: (typeof LAB)[],
          answer: { status?: number; unblock?: Promise<unknown> } = {},
        ) {
          server.mount(contract.organizations.listMyOrganizations, {
            body: memberships,
            ...answer,
          });
          attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
          const { register } = mountRegistration();
          render(
            <CalibrationWizard
              family="minipar"
              organizationId={ORGANIZATION_ID}
              onClose={vi.fn()}
            />,
          );
          await openConnect();
          return register;
        }

        it("registers the unit in it when the operator belongs to it", async () => {
          const register = await plugInUnit([PERSONAL, LAB]);

          await waitFor(() => {
            expect(register.body).toMatchObject({ organizationId: ORGANIZATION_ID });
          });
          expect(
            screen.getByRole("combobox", { name: "organizations.picker.label" }),
          ).toHaveTextContent("Lab A");
        });

        // A whole tray never lands in a personal workspace by a default nobody chose.
        it("waits for the operator to pick an organization when they do not belong to it", async () => {
          const register = await plugInUnit([PERSONAL, OTHER_LAB]);

          expect(
            await screen.findByText("iot.calibration.sitting.prepare.chooseOrganization"),
          ).toBeInTheDocument();
          const picker = screen.getByRole("combobox", { name: "organizations.picker.label" });
          expect(picker).toHaveTextContent("organizations.picker.choose");
          const registerUnit = await screen.findByRole("button", {
            name: "iot.calibration.sitting.register",
          });
          expect(registerUnit).toBeDisabled();

          await userEvent.click(picker);
          await userEvent.click(screen.getByRole("option", { name: "Lab B" }));
          expect(register.called).toBe(false);
          await userEvent.click(registerUnit);

          await waitFor(() => {
            expect(register.body).toMatchObject({ organizationId: OTHER_LAB.id });
          });
        });

        it("registers the unit in the personal workspace of an operator in no organization", async () => {
          const register = await plugInUnit([PERSONAL]);

          await waitFor(() => {
            expect(register.called).toBe(true);
          });
          expect(register.body).not.toHaveProperty("organizationId");
        });

        it("waits for the operator's organizations before it registers a unit", async () => {
          const memberships = Promise.withResolvers<void>();
          const register = await plugInUnit([PERSONAL, LAB], { unblock: memberships.promise });

          expect(
            await screen.findByText("iot.calibration.sitting.awaitingOrganizations"),
          ).toBeInTheDocument();
          expect(register.called).toBe(false);
          memberships.resolve();

          await waitFor(() => {
            expect(register.body).toMatchObject({ organizationId: ORGANIZATION_ID });
          });
        });

        it("holds new units, and says so, when the organizations cannot be loaded", async () => {
          const register = await plugInUnit([], { status: 500 });

          expect(
            await screen.findByText("iot.calibration.sitting.prepare.organizationsFailed"),
          ).toBeInTheDocument();
          expect(
            await screen.findByText("iot.calibration.sitting.awaitingPrepare"),
          ).toBeInTheDocument();
          expect(register.called).toBe(false);

          server.mount(contract.organizations.listMyOrganizations, { body: [PERSONAL, LAB] });
          await userEvent.click(
            screen.getByRole("button", {
              name: "iot.calibration.sitting.prepare.retryOrganizations",
            }),
          );
          const registerUnit = screen.getByRole("button", {
            name: "iot.calibration.sitting.register",
          });
          await waitFor(() => {
            expect(registerUnit).toBeEnabled();
          });
          await userEvent.click(registerUnit);

          await waitFor(() => {
            expect(register.body).toMatchObject({ organizationId: ORGANIZATION_ID });
          });
        });
      });

      it("offers no Register on a device's own page, where the device is known", async () => {
        attachMiniPar([420, 150, 8.33], "ffeeddccbbaa");
        const lookup = server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
        renderWizard();
        await openConnect();

        expect(
          screen.queryByRole("button", { name: "iot.calibration.sitting.register" }),
        ).toBeNull();
        expect(lookup.called).toBe(false);
      });
    });

    describe("a MultispeQ, which reports four bytes of its address", () => {
      const FIT = createIotDevice({
        deviceType: "multispeq",
        serialNumber: "A0:B1:C2:D3:E4:F5",
        name: "Bench MultispeQ",
      });

      function renderMultispeqSitting(fits: IotDevice[]) {
        server.mount(contract.iot.lookupIotDevice, { body: { device: null, fits } });
        const console = miniparConsole([420, 150, 8.33]);
        const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
        driver.initialize(console.transport);
        mountConnections({
          connections: [
            {
              id: "conn-1",
              label: "MultispeQ",
              family: "multispeq",
              identity: { family: "multispeq", deviceId: "a0:b1:c2:d3", raw: {} },
              driver,
            },
          ],
        });
        render(<CalibrationWizard family="multispeq" onClose={vi.fn()} />);
      }

      async function openConnect() {
        await userEvent.click(await screen.findByRole("radio"));
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await screen.findByText("iot.calibration.connect.connected");
      }

      it("offers the one device whose address holds them for Next to confirm, and sends them with the run", async () => {
        const createRun = server.mount(contract.iot.createCalibrationRun, {
          status: 201,
          body: createCalibrationRun({ deviceId: FIT.id, definitionId: DEFINITION_ID }),
        });
        renderMultispeqSitting([FIT]);
        await openConnect();

        expect(
          await screen.findByText("iot.calibration.sitting.whichDevicePartHint"),
        ).toBeInTheDocument();
        expect(screen.getByRole("radio", { name: /Bench MultispeQ/ })).toBeChecked();
        expect(
          screen.queryByRole("button", { name: "iot.calibration.sitting.register" }),
        ).toBeNull();

        await waitFor(() => {
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });
        await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
        await answerThreePoints();

        await waitFor(() => {
          expect(createRun.params.deviceId).toBe(FIT.id);
        });
        expect(createRun.body).toMatchObject({ reportedSerial: "a0:b1:c2:d3" });
      });

      it("leaves the choice to the operator when two addresses hold them", async () => {
        const twin = createIotDevice({
          deviceType: "multispeq",
          serialNumber: "FF:FF:A0:B1:C2:D3",
          name: "Twin MultispeQ",
        });
        renderMultispeqSitting([FIT, twin]);
        await openConnect();

        expect(await screen.findByRole("radio", { name: /Twin MultispeQ/ })).not.toBeChecked();
        expect(screen.getByRole("radio", { name: /Bench MultispeQ/ })).not.toBeChecked();
        expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
      });
    });

    describe("preparing a tray", () => {
      const NEW_DEVICE = createIotDevice({
        deviceType: "minipar",
        serialNumber: "FF:EE:DD:CC:BB:AA",
        name: "MiniPAR 01",
      });
      const PERSONAL = createMyOrganization({ id: "org-personal", isPersonal: true });
      const LAB = createMyOrganization({ name: "Lab A", isPersonal: false });
      const OTHER_LAB = createMyOrganization({ name: "Lab B", isPersonal: false });
      const TRAY = createIotDeviceGroup({ name: "Tray 7", organizationId: OTHER_LAB.id });
      const RELEASE = createFirmwareRelease({ version: "v1.4.0" });

      // Memberships are read for a signed-in operator only.
      beforeEach(() => {
        vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
        server.mount(contract.organizations.listMyOrganizations, {
          body: [PERSONAL, LAB, OTHER_LAB],
        });
        server.mount(contract.iot.listIotDeviceGroups, { body: [TRAY] });
        server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [RELEASE] } });
        mountDeviceAccess();
      });

      afterEach(() => {
        vi.mocked(useSession).mockReturnValue(createUseSessionResult());
        flashes.calls = [];
        flashes.script = undefined;
      });

      /**
       * The unit's device as the flash reads it, for its capabilities. The lookup's path also
       * matches the device's, so the lookup is mounted again after it.
       */
      function mountDeviceAccess(capabilities = createCapabilities()) {
        mountDeviceDetail({ capabilities });
        mountUnitLookup();
      }

      function mountUnitLookup() {
        server.mount(contract.iot.lookupIotDevice, {
          body: (call: SpyCall) => ({
            device: serialsMatch(call.query.serialNumber, REGISTERED.serialNumber, "minipar")
              ? REGISTERED
              : null,
          }),
        });
      }

      /** A MiniPAR on a port the sitting can hand to the flasher. */
      function plugMiniPar(deviceId: string | undefined, firmwareVersion?: string, id = "conn-1") {
        const console = miniparConsole([420, 150, 8.33]);
        const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
        driver.initialize(console.transport);
        return mountConnections({
          connections: [
            {
              id,
              label: "MiniPAR",
              family: "minipar",
              identity: { family: "minipar", deviceId, firmwareVersion, raw: {} },
              driver,
              port: fakePort(),
            },
          ],
        });
      }

      /** Leaves the port empty once the unit is released, until the next connection plugs one in. */
      function releasesTo(connections: Connections, plugNext: () => void) {
        vi.mocked(connections.connect).mockImplementation(() => {
          plugNext();
          return Promise.resolve();
        });
        vi.mocked(connections.disconnectAll).mockImplementation(() => {
          mountConnections({ connect: connections.connect });
          return Promise.resolve();
        });
      }

      async function openConnect() {
        await chooseProcedure();
        await screen.findByText("iot.calibration.connect.connected");
      }

      async function pickTray(name: string) {
        await userEvent.click(
          await screen.findByRole("combobox", {
            name: "iot.calibration.sitting.prepare.groupLabel",
          }),
        );
        await userEvent.click(await screen.findByRole("option", { name }));
      }

      function mountMembers(status = 200) {
        return server.mount(contract.iot.addIotDeviceGroupMembers, {
          status,
          body:
            status === 200
              ? []
              : {
                  defined: false,
                  code: "FORBIDDEN",
                  status,
                  message: "You cannot manage this device",
                  data: {},
                },
        });
      }

      describe("its group", () => {
        it("registers new units in the organization of the group picked, and puts each in it", async () => {
          plugMiniPar("ffeeddccbbaa");
          let registered: typeof NEW_DEVICE | null = null;
          server.mount(contract.iot.lookupIotDevice, {
            body: (call: SpyCall) => ({
              device:
                registered !== null &&
                serialsMatch(call.query.serialNumber, registered.serialNumber, "minipar")
                  ? registered
                  : null,
            }),
          });
          const register = server.mount(contract.iot.registerIotDevice, {
            status: 201,
            body: () => {
              registered = NEW_DEVICE;
              return NEW_DEVICE;
            },
          });
          const members = mountMembers();
          renderSitting();
          await openConnect();

          // No organization of the operator's is the calibration's, so new units wait for one.
          expect(
            await screen.findByText("iot.calibration.sitting.prepare.chooseOrganization"),
          ).toBeInTheDocument();
          await pickTray("Tray 7");

          expect(
            screen.getByRole("combobox", { name: "organizations.picker.label" }),
          ).toHaveTextContent("Lab B");
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.sitting.register" }),
          );

          await waitFor(() => {
            expect(register.body).toMatchObject({ organizationId: OTHER_LAB.id });
          });
          await waitFor(() => {
            expect(members.body).toEqual({ deviceIds: [NEW_DEVICE.id] });
          });
          expect(members.params.groupId).toBe(TRAY.id);
        });

        it("creates a group by name in the sitting's organization, and puts the tray in it", async () => {
          plugMiniPar("a4cf12aa93b0");
          const created = createIotDeviceGroup({ name: "Tray 8", organizationId: LAB.id });
          const groups: (typeof TRAY)[] = [];
          server.mount(contract.iot.listIotDeviceGroups, { body: () => groups });
          const create = server.mount(contract.iot.createIotDeviceGroup, {
            status: 201,
            body: () => {
              groups.push(created);
              return created;
            },
          });
          const members = mountMembers();
          render(<CalibrationWizard family="minipar" organizationId={LAB.id} onClose={vi.fn()} />);
          await openConnect();

          await userEvent.type(
            await screen.findByRole("textbox", {
              name: "iot.calibration.sitting.prepare.newGroupLabel",
            }),
            "Tray 8",
          );
          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.sitting.prepare.createGroup" }),
          );

          await waitFor(() => {
            expect(create.body).toEqual({ name: "Tray 8", organizationId: LAB.id });
          });
          expect(
            await screen.findByRole("combobox", {
              name: "iot.calibration.sitting.prepare.groupLabel",
            }),
          ).toHaveTextContent("Tray 8");
          // Recognised before the group existed, so it joins as it moves on to be measured.
          await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
          await waitFor(() => {
            expect(members.params.groupId).toBe(created.id);
          });
          expect(members.body).toEqual({ deviceIds: [REGISTERED.id] });
        });

        it("refuses to create a group with no name", async () => {
          plugMiniPar("a4cf12aa93b0");
          const create = server.mount(contract.iot.createIotDeviceGroup, {
            status: 201,
            body: createIotDeviceGroup(),
          });
          render(<CalibrationWizard family="minipar" organizationId={LAB.id} onClose={vi.fn()} />);
          await openConnect();

          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.prepare.createGroup",
            }),
          );

          expect(
            await screen.findByText("iot.calibration.sitting.prepare.newGroupRequired"),
          ).toBeInTheDocument();
          expect(create.called).toBe(false);
        });

        it("waits to create a group until the sitting's organization is chosen", async () => {
          plugMiniPar("a4cf12aa93b0");
          const create = server.mount(contract.iot.createIotDeviceGroup, {
            status: 201,
            body: createIotDeviceGroup({ name: "Tray 8", organizationId: LAB.id }),
          });
          renderSitting();
          await openConnect();

          await userEvent.type(
            await screen.findByRole("textbox", {
              name: "iot.calibration.sitting.prepare.newGroupLabel",
            }),
            "Tray 8",
          );
          const createGroup = screen.getByRole("button", {
            name: "iot.calibration.sitting.prepare.createGroup",
          });
          expect(createGroup).toBeDisabled();
          expect(
            screen.getByText("iot.calibration.sitting.prepare.createGroupWaits"),
          ).toBeInTheDocument();

          await userEvent.click(
            screen.getByRole("combobox", { name: "organizations.picker.label" }),
          );
          await userEvent.click(screen.getByRole("option", { name: "Lab A" }));
          await userEvent.click(createGroup);

          await waitFor(() => {
            expect(create.body).toEqual({ name: "Tray 8", organizationId: LAB.id });
          });
          expect(screen.queryByText("iot.calibration.sitting.prepare.createGroupWaits")).toBeNull();
        });

        it("puts a unit in the group as soon as the port names it, before it is measured", async () => {
          plugMiniPar("a4cf12aa93b0");
          const lookupHeld = Promise.withResolvers<void>();
          server.mount(contract.iot.lookupIotDevice, {
            unblock: lookupHeld.promise,
            body: { device: REGISTERED },
          });
          const members = mountMembers();
          const createRun = server.mount(contract.iot.createCalibrationRun, {
            status: 201,
            body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
          });
          renderSitting();
          await openConnect();
          await pickTray("Tray 7");

          lookupHeld.resolve();

          await waitFor(() => {
            expect(members.body).toEqual({ deviceIds: [REGISTERED.id] });
          });
          expect(members.callCount).toBe(1);
          expect(createRun.called).toBe(false);
        });

        it("names at review a unit that could not join the group, with why", async () => {
          plugMiniPar("a4cf12aa93b0");
          const members = mountMembers(403);
          renderSitting();
          await openConnect();
          await pickTray("Tray 7");
          await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
          await answerThreePoints();
          await waitFor(() => {
            expect(members.called).toBe(true);
          });
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.sitting.review:1" }),
          );

          const notJoined = await screen.findByRole("list", {
            name: "iot.calibration.sitting.notJoined.listLabel",
          });
          expect(
            screen.getByText("iot.calibration.sitting.notJoined.title:Tray 7"),
          ).toBeInTheDocument();
          expect(within(notJoined).getByText("Bench MiniPAR")).toBeInTheDocument();
          expect(within(notJoined).getByText(/You cannot manage this device/)).toBeInTheDocument();
        });
      });

      describe("its release", () => {
        it("says why a family that is not switched on is not flashed, and runs the tray with no flash", async () => {
          plugMiniPar("a4cf12aa93b0");
          const releases = server.mount(contract.iot.listIotFirmwareReleases, {
            body: { releases: [RELEASE] },
          });
          renderSitting();
          await openConnect();

          expect(
            screen.getByText("iot.groups.bench.flash.ineligible.notSwitchedOn:MiniPAR"),
          ).toBeInTheDocument();
          expect(screen.queryByRole("combobox", { name: /releaseLabel/ })).toBeNull();
          await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
          await answerThreePoints();

          expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
          expect(screen.queryByText(/iot\.calibration\.sitting\.step\.flashed/)).toBeNull();
          expect(releases.called).toBe(false);
          expect(flashes.calls).toEqual([]);
        });

        it("picks the family's newest stable release, and flashes none when the operator picks none", async () => {
          switchedOn.families = ["ambit", "minipar"];
          server.mount(contract.iot.listIotFirmwareReleases, {
            body: {
              releases: [
                createFirmwareRelease({ version: "v1.5.0-rc.1", prerelease: true }),
                RELEASE,
                createFirmwareRelease({ version: "v1.3.0" }),
              ],
            },
          });
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          renderSitting();
          await openConnect();

          const picker = await screen.findByRole("combobox", { name: /releaseLabel/ });
          await waitFor(() => {
            expect(picker).toHaveTextContent("v1.4.0");
          });
          expect(
            screen.getByRole("button", { name: "iot.calibration.sitting.flash.start:v1.4.0" }),
          ).toBeInTheDocument();

          await userEvent.click(picker);
          await userEvent.click(
            screen.getByRole("option", { name: "iot.groups.bench.credentials.keepRunning" }),
          );

          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
          expect(screen.queryByRole("button", { name: /sitting\.flash\.start/ })).toBeNull();
        });

        it("offers no release to a tray of Ambytes, and says where they are prepared", async () => {
          switchedOn.families = ["ambit", "ambyte", "minipar"];
          server.mount(contract.iot.listCalibrationDefinitions, {
            body: [createCalibrationDefinitionSummary({ id: DEFINITION_ID, family: "ambyte" })],
          });
          mountProcedure(createCalibrationDefinition({ id: DEFINITION_ID, family: "ambyte" }));
          const releases = server.mount(contract.iot.listIotFirmwareReleases, {
            body: { releases: [RELEASE] },
          });
          mountConnections({
            connections: [
              {
                id: "conn-1",
                label: "Device",
                family: "generic",
                identity: { family: "generic", raw: {} },
                driver: new GenericDeviceDriver(),
                port: fakePort(),
              },
            ],
          });
          render(<CalibrationWizard family="ambyte" onClose={vi.fn()} />);
          await openConnect();

          expect(screen.getByText("iot.calibration.sitting.prepare.noAmbytes")).toBeInTheDocument();
          expect(screen.queryByRole("combobox", { name: /releaseLabel/ })).toBeNull();
          expect(screen.queryByRole("button", { name: /sitting\.flash\.start/ })).toBeNull();
          expect(
            screen.queryByRole("button", { name: "iot.calibration.sitting.boot.read" }),
          ).toBeNull();
          expect(releases.called).toBe(false);
        });
      });

      describe("its flash", () => {
        beforeEach(() => {
          switchedOn.families = ["ambit", "minipar"];
        });

        it("flashes a unit with the picked release before it is measured, on the port it held, and measures it on the port it came back on", async () => {
          const connections = plugMiniPar("a4cf12aa93b0", "1.3.0");
          const handed = connections.connections[0]?.port;
          const returned = fakePort();
          flashes.script = (report) => {
            report.onStage("writing");
            return Promise.resolve({
              end: { kind: "succeeded", version: "1.4.0" },
              unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: returned }),
            });
          };
          const createRun = server.mount(contract.iot.createCalibrationRun, {
            status: 201,
            body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
          });
          renderSitting();
          await openConnect();

          // Nothing is measured before the flash.
          expect(screen.queryByRole("button", { name: "iot.calibration.cta.next" })).toBeNull();
          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );

          expect(
            await screen.findByText("iot.calibration.sitting.step.flashed.done"),
          ).toBeInTheDocument();
          expect(flashes.calls).toEqual([
            {
              deviceId: REGISTERED.id,
              serialNumber: REGISTERED.serialNumber,
              release: "v1.4.0",
              port: handed,
            },
          ]);
          expect(connections.disconnectAll).toHaveBeenCalled();
          expect(connections.connect).toHaveBeenCalledWith("serial", returned);
          expect(createRun.called).toBe(false);

          await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
          await answerThreePoints();

          expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
          expect(createRun.called).toBe(true);
          expect(screen.getByText("iot.calibration.sitting.step.flashed.done")).toBeInTheDocument();
        });

        it("flashes a unit while the bench's other roles are still unbound, and holds Flash until its port is back", async () => {
          mountProcedure(AUTOMATED_DEFINITION);
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          const unitBack = Promise.withResolvers<UnitReturn>();
          flashes.script = () =>
            Promise.resolve({
              end: { kind: "succeeded", version: "1.4.0" },
              unitReturn: unitBack.promise,
            });
          renderSitting();
          await openConnect();

          const flash = await screen.findByRole("button", {
            name: "iot.calibration.sitting.flash.start:v1.4.0",
          });
          await userEvent.click(flash);

          // The row has ended, but the unit's port is not back yet.
          expect(
            await screen.findByText("iot.groups.bench.flash.row.succeeded"),
          ).toBeInTheDocument();
          expect(flash).toBeDisabled();
          unitBack.resolve({ kind: "source" });

          expect(
            await screen.findByText("iot.calibration.sitting.step.flashed.done"),
          ).toBeInTheDocument();
          expect(flashes.calls).toHaveLength(1);
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
        });

        it("holds Connect while a unit is flashed, and leaves the instruments' buttons live", async () => {
          Object.defineProperty(navigator, "serial", { value: {}, configurable: true });
          mountProcedure(AUTOMATED_DEFINITION);
          const connections = plugMiniPar("a4cf12aa93b0", "1.3.0");
          vi.mocked(connections.disconnectAll).mockImplementation(() => {
            mountConnections({ connect: connections.connect });
            return Promise.resolve();
          });
          const flashed = Promise.withResolvers<MemberFlashed>();
          flashes.script = () => flashed.promise;
          renderSitting();
          await openConnect();
          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );

          const connect = await screen.findByRole("button", {
            name: "iot.calibration.connect.action",
          });
          expect(connect).toBeDisabled();
          for (const role of screen.getAllByRole("button", {
            name: "iot.calibration.connect.roleAction",
          })) {
            expect(role).toBeEnabled();
          }

          flashed.resolve({
            end: { kind: "succeeded", version: "1.4.0" },
            unitReturn: Promise.resolve<UnitReturn>({ kind: "lost" }),
          });
          await waitFor(() => {
            expect(connect).toBeEnabled();
          });
          Reflect.deleteProperty(navigator, "serial");
        });

        it("puts a flash's result on the unit that was flashed, whatever is plugged in meanwhile", async () => {
          const OTHER = createIotDevice({
            deviceType: "minipar",
            serialNumber: "A4:CF:12:AA:93:B1",
            name: "Bench MiniPAR 2",
          });
          server.mount(contract.iot.lookupIotDevice, {
            body: (call: SpyCall) => ({
              device:
                [REGISTERED, OTHER].find((device) =>
                  serialsMatch(call.query.serialNumber, device.serialNumber, "minipar"),
                ) ?? null,
            }),
          });
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          const flashed = Promise.withResolvers<MemberFlashed>();
          flashes.script = () => flashed.promise;
          const onClose = vi.fn();
          const { rerender } = render(<CalibrationWizard family="minipar" onClose={onClose} />);
          await openConnect();
          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );

          plugMiniPar("a4cf12aa93b1", "1.3.0");
          rerender(<CalibrationWizard family="minipar" onClose={onClose} />);
          expect(await screen.findByPlaceholderText("MiniPAR 02")).toBeInTheDocument();
          flashed.resolve({
            end: { kind: "succeeded", version: "1.4.0" },
            unitReturn: Promise.resolve<UnitReturn>({ kind: "source" }),
          });

          const outcome = await screen.findByText("iot.calibration.sitting.step.flashed.done");
          const row = outcome.closest("ul")?.closest("li");
          expect(row).toHaveTextContent("Bench MiniPAR");
          expect(row).not.toHaveTextContent("Bench MiniPAR 2");
          const flash = screen.getByRole("list", { name: "iot.calibration.sitting.flash.title" });
          expect(within(flash).getByText("Bench MiniPAR")).toBeInTheDocument();
        });

        it("does not flash a unit already on the picked release, and says so on its row", async () => {
          plugMiniPar("a4cf12aa93b0", "1.4.0");
          renderSitting();
          await openConnect();

          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );

          expect(
            await screen.findByText("iot.calibration.sitting.step.flashed.already"),
          ).toBeInTheDocument();
          expect(
            screen.getAllByText("errors.reason.ALREADY_ON_RELEASE:v1.4.0").length,
          ).toBeGreaterThan(0);
          expect(flashes.calls).toEqual([]);
          expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeEnabled();
        });

        it("keeps a unit whose flash failed, with the step, the reason and what it printed, and takes the next", async () => {
          const connections = plugMiniPar("a4cf12aa93b0", "1.3.0");
          flashes.script = (report) => {
            report.onStage("restarting");
            return Promise.resolve({
              end: {
                kind: "failed",
                reason: {
                  code: "RESTART_VERSION_MISMATCH",
                  values: { expected: "1.4.0", reported: "1.3.0" },
                },
                step: "restart",
                deviceMessage: "MiniPAR Ready FW:1.3.0",
              },
              unitReturn: Promise.resolve<UnitReturn>({ kind: "lost" }),
            });
          };
          const createRun = server.mount(contract.iot.createCalibrationRun, {
            status: 201,
            body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
          });
          renderSitting();
          await openConnect();

          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );

          expect(
            await screen.findByText("iot.calibration.sitting.step.flashed.failed"),
          ).toBeInTheDocument();
          expect(
            screen.getAllByText(
              "iot.devices.firmware.flashes.stoppedAt:iot.devices.firmware.flashes.step.restart",
            ).length,
          ).toBeGreaterThan(0);
          expect(
            screen.getAllByText(/errors\.reason\.RESTART_VERSION_MISMATCH:1\.4\.0:1\.3\.0/).length,
          ).toBeGreaterThan(0);
          expect(
            screen.getAllByText("iot.devices.firmware.flashes.deviceMessage").length,
          ).toBeGreaterThan(0);
          expect(screen.getAllByText("MiniPAR Ready FW:1.3.0").length).toBeGreaterThan(0);
          expect(connections.connect).not.toHaveBeenCalled();
          expect(screen.queryByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();

          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
          );

          expect(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          ).toBeInTheDocument();
          expect(
            screen.getByText("iot.calibration.sitting.step.flashed.failed"),
          ).toBeInTheDocument();
          expect(createRun.called).toBe(false);
        });

        it("gives a unit swapped in after its turn's flash a turn of its own, with its own flash", async () => {
          const OTHER = createIotDevice({
            deviceType: "minipar",
            serialNumber: "A4:CF:12:AA:93:B1",
            name: "Bench MiniPAR 2",
          });
          server.mount(contract.iot.listIotDevices, { body: [REGISTERED, OTHER] });
          server.mount(contract.iot.lookupIotDevice, {
            body: (call: SpyCall) => ({
              device:
                [REGISTERED, OTHER].find((device) =>
                  serialsMatch(call.query.serialNumber, device.serialNumber, "minipar"),
                ) ?? null,
            }),
          });
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          flashes.script = () =>
            Promise.resolve({
              end: { kind: "succeeded", version: "1.4.0" },
              unitReturn: Promise.resolve<UnitReturn>({ kind: "source" }),
            });
          const onClose = vi.fn();
          const { rerender } = render(<CalibrationWizard family="minipar" onClose={onClose} />);
          await openConnect();
          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );
          await screen.findByText("iot.calibration.sitting.step.flashed.done");

          plugMiniPar("a4cf12aa93b1", "1.3.0");
          rerender(<CalibrationWizard family="minipar" onClose={onClose} />);
          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );

          await waitFor(() => {
            expect(flashes.calls.map((call) => call.deviceId)).toEqual([REGISTERED.id, OTHER.id]);
          });
          expect(
            await screen.findAllByText("iot.calibration.sitting.step.flashed.done"),
          ).toHaveLength(2);
        });

        describe("a unit registered by hand", () => {
          withSerialPorts();

          it("gets a turn and a flash of its own after another one's flash", async () => {
            mountRegistrations([REGISTERED]);
            // The flash hands the first unit's port back before the second one is connected.
            releasesTo(plugMiniPar("ffeeddccbbaa", "1.3.0"), () =>
              releasesTo(plugMiniPar("ffeeddccbbaa", "1.4.0"), () =>
                plugMiniPar("112233445566", "1.3.0"),
              ),
            );
            flashes.script = () =>
              Promise.resolve({
                end: { kind: "succeeded", version: "1.4.0" },
                unitReturn: Promise.resolve<UnitReturn>({ kind: "source" }),
              });
            const onClose = vi.fn();
            const { rerender } = render(<CalibrationWizard family="minipar" onClose={onClose} />);
            await openConnect();
            await userEvent.type(
              await screen.findByLabelText("iot.calibration.sitting.prepare.nameLabel"),
              "Bay 3",
            );
            await registerByHand("Bay 3");
            await flashUnit();
            await screen.findByText("iot.calibration.sitting.step.flashed.done");

            await userEvent.click(
              screen.getByRole("button", { name: "iot.calibration.connect.disconnect" }),
            );
            rerender(<CalibrationWizard family="minipar" onClose={onClose} />);
            await userEvent.click(
              await screen.findByRole("button", { name: "iot.calibration.connect.action" }),
            );
            expect(await screen.findByPlaceholderText("MiniPAR 02")).toHaveValue("");
            await registerByHand("MiniPAR 02");
            await flashUnit();

            expect(
              await screen.findAllByText("iot.calibration.sitting.step.flashed.done"),
            ).toHaveLength(2);
            expect(new Set(flashes.calls.map((call) => call.deviceId)).size).toBe(2);
            expect(screen.getByText("Bay 3")).toBeInTheDocument();
          });

          async function flashUnit() {
            await userEvent.click(
              await screen.findByRole("button", {
                name: "iot.calibration.sitting.flash.start:v1.4.0",
              }),
            );
          }
        });

        // Its old firmware reports no serial, so the operator names it; the new one does report it.
        it.each([
          { answer: "no device", lookup: { device: null } },
          {
            answer: "that it may be the device named",
            lookup: { device: null, uncomparable: [REGISTERED] },
          },
          {
            answer: "another device of the same address",
            lookup: {
              device: createIotDevice({
                deviceType: "minipar",
                serialNumber: "a4cf12aa93b0",
                name: "Second record",
              }),
            },
          },
        ])(
          "keeps a unit on the device named for it before its flash, when the lookup then answers $answer",
          async ({ lookup }) => {
            plugMiniPar(undefined, "1.3.0");
            const lookupIotDevice = server.mount(contract.iot.lookupIotDevice, { body: lookup });
            const register = server.mount(contract.iot.registerIotDevice, {
              status: 201,
              body: NEW_DEVICE,
            });
            const createRun = server.mount(contract.iot.createCalibrationRun, {
              status: 201,
              body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
            });
            flashes.script = () =>
              Promise.resolve({
                end: { kind: "succeeded", version: "1.4.0" },
                unitReturn: Promise.resolve<UnitReturn>({ kind: "source" }),
              });
            const onClose = vi.fn();
            const { rerender } = render(
              <CalibrationWizard family="minipar" organizationId={LAB.id} onClose={onClose} />,
            );
            await openConnect();
            await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
            await userEvent.click(
              await screen.findByRole("button", {
                name: "iot.calibration.sitting.flash.start:v1.4.0",
              }),
            );
            await screen.findByText("iot.calibration.sitting.step.flashed.done");

            plugMiniPar("a4cf12aa93b0", "1.4.0");
            rerender(
              <CalibrationWizard family="minipar" organizationId={LAB.id} onClose={onClose} />,
            );
            await waitFor(() => expect(lookupIotDevice.called).toBe(true));
            await waitFor(() => {
              expect(screen.queryByText("iot.calibration.sitting.whichDevice")).toBeNull();
            });
            expect(
              screen.queryByRole("button", { name: "iot.calibration.sitting.register" }),
            ).toBeNull();
            await userEvent.click(
              await screen.findByRole("button", { name: "iot.calibration.cta.next" }),
            );
            await answerThreePoints();

            await screen.findByText("iot.calibration.sitting.recorded");
            expect(createRun.params.deviceId).toBe(REGISTERED.id);
            expect(createRun.body).toMatchObject({ reportedSerial: "a4cf12aa93b0" });
            expect(register.called).toBe(false);
            expect(flashes.calls.map((call) => call.deviceId)).toEqual([REGISTERED.id]);
            expect(screen.getAllByText("iot.calibration.sitting.step.recorded.done")).toHaveLength(
              1,
            );
            expect(screen.getAllByText("iot.calibration.sitting.step.flashed.done")).toHaveLength(
              1,
            );
          },
        );

        describe("whose unit comes back on another port", () => {
          const OTHER = createIotDevice({
            deviceType: "minipar",
            serialNumber: "A4:CF:12:AA:93:B1",
            name: "Bench MiniPAR 2",
          });

          beforeEach(() => {
            flashes.script = () =>
              Promise.resolve({
                end: { kind: "succeeded", version: "1.4.0" },
                unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: fakePort() }),
              });
            server.mount(contract.iot.lookupIotDevice, {
              body: (call: SpyCall) => ({
                device:
                  [REGISTERED, OTHER].find((device) =>
                    serialsMatch(call.query.serialNumber, device.serialNumber, "minipar"),
                  ) ?? null,
              }),
            });
          });

          /** Flashes the unit, starts its capture on the port it came back on, and stops it there. */
          async function flashThenStopCapture(serial: string | undefined) {
            releasesTo(plugMiniPar(serial, "1.3.0"), () => {
              plugMiniPar(serial, "1.4.0", "conn-2");
            });
            const onClose = vi.fn();
            const { rerender } = render(<CalibrationWizard family="minipar" onClose={onClose} />);
            await openConnect();
            if (serial === undefined) {
              await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
            }
            await userEvent.click(
              await screen.findByRole("button", {
                name: "iot.calibration.sitting.flash.start:v1.4.0",
              }),
            );
            await screen.findByText("iot.calibration.sitting.step.flashed.done");
            await pressNext();
            const stop = await screen.findByRole("button", {
              name: "iot.calibration.capture.stop",
            });

            function plugIn(next?: string) {
              plugMiniPar(next, "1.3.0", "conn-3");
              rerender(<CalibrationWizard family="minipar" onClose={onClose} />);
            }

            async function pullAndStop() {
              mountConnections();
              rerender(<CalibrationWizard family="minipar" onClose={onClose} />);
              await userEvent.click(stop);
              await screen.findByRole("button", { name: "iot.calibration.write.reconnect" });
            }
            return { stop, plugIn, pullAndStop };
          }

          it("measures it there again after a stopped capture, in the same turn", async () => {
            const { stop } = await flashThenStopCapture("a4cf12aa93b0");
            await userEvent.click(stop);

            await pressRetry();
            await answerThreePoints();

            expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
            expect(
              screen.getByText("iot.calibration.sitting.step.recorded.done"),
            ).toBeInTheDocument();
            expect(
              screen.getByText("iot.calibration.sitting.step.flashed.done"),
            ).toBeInTheDocument();
          });

          it("offers another unit plugged in for it a flash of its own, and shows none of the first one's", async () => {
            const { plugIn, pullAndStop } = await flashThenStopCapture("a4cf12aa93b0");
            await pullAndStop();
            plugIn("a4cf12aa93b1");

            const flash = await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            });
            expect(
              screen.queryByRole("list", { name: "iot.calibration.sitting.flash.title" }),
            ).toBeNull();
            await waitFor(() => {
              expect(flash).toBeEnabled();
            });
            await userEvent.click(flash);

            await waitFor(() => {
              expect(flashes.calls.map((call) => call.deviceId)).toEqual([REGISTERED.id, OTHER.id]);
            });
            expect(
              await screen.findAllByText("iot.calibration.sitting.step.flashed.done"),
            ).toHaveLength(2);
          });

          it("flashes it once, though the operator names it again after its cable was pulled", async () => {
            const { plugIn, pullAndStop } = await flashThenStopCapture(undefined);
            await pullAndStop();
            plugIn();
            await userEvent.click(await screen.findByRole("radio", { name: /Bench MiniPAR/ }));
            await pressNext();
            await answerThreePoints();

            expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
            expect(flashes.calls.map((call) => call.deviceId)).toEqual([REGISTERED.id]);
            expect(
              screen.getByText("iot.calibration.sitting.step.flashed.done"),
            ).toBeInTheDocument();
          });
        });

        describe("beside a unit nobody registered", () => {
          function mountOnTheSpot() {
            let registered: typeof NEW_DEVICE | null = null;
            server.mount(contract.iot.lookupIotDevice, {
              body: (call: SpyCall) => ({
                device:
                  [REGISTERED, registered]
                    .filter((device) => device !== null)
                    .find(({ serialNumber }) =>
                      serialsMatch(call.query.serialNumber, serialNumber, "minipar"),
                    ) ?? null,
              }),
            });
            return server.mount(contract.iot.registerIotDevice, {
              status: 201,
              body: () => {
                registered = NEW_DEVICE;
                return NEW_DEVICE;
              },
            });
          }

          function renderSwappable() {
            const onClose = vi.fn();
            const { rerender } = render(
              <CalibrationWizard family="minipar" organizationId={LAB.id} onClose={onClose} />,
            );
            return () =>
              rerender(
                <CalibrationWizard family="minipar" organizationId={LAB.id} onClose={onClose} />,
              );
          }

          async function pressFlash() {
            const flash = await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            });
            await waitFor(() => {
              expect(flash).toBeEnabled();
            });
            await userEvent.click(flash);
          }

          it("shows the new unit nothing of the failed flash before it", async () => {
            const register = mountOnTheSpot();
            plugMiniPar("a4cf12aa93b0", "1.3.0");
            flashes.script = () =>
              Promise.resolve({
                end: {
                  kind: "failed",
                  reason: { code: "FLASH_WRITE_FAILED", values: {} },
                  step: "write",
                },
                unitReturn: Promise.resolve<UnitReturn>({ kind: "lost" }),
              });
            const update = renderSwappable();
            await openConnect();
            await pressFlash();
            await screen.findByText("iot.calibration.sitting.step.flashed.failed");
            expect(
              screen.getByRole("list", { name: "iot.calibration.sitting.flash.title" }),
            ).toBeInTheDocument();

            plugMiniPar("ffeeddccbbaa", "1.3.0", "conn-2");
            update();

            await waitFor(() => {
              expect(register.body).toMatchObject({ name: "MiniPAR 02" });
            });
            await waitFor(() => {
              expect(
                screen.queryByRole("list", { name: "iot.calibration.sitting.flash.title" }),
              ).toBeNull();
            });
            expect(
              screen.getByText("iot.calibration.sitting.step.flashed.failed"),
            ).toBeInTheDocument();
          });

          it("keeps the flash of a unit it registered in view once that unit is back on another port", async () => {
            const register = mountOnTheSpot();
            const connections = plugMiniPar("ffeeddccbbaa", "1.3.0");
            releasesTo(connections, () => {
              plugMiniPar("ffeeddccbbaa", "1.4.0", "conn-2");
            });
            flashes.script = () =>
              Promise.resolve({
                end: { kind: "succeeded", version: "1.4.0" },
                unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: fakePort() }),
              });
            renderSwappable();
            await openConnect();
            await pressFlash();

            await waitFor(() => {
              expect(
                screen.getByRole("button", { name: "iot.calibration.cta.next" }),
              ).toBeEnabled();
            });
            expect(connections.connect).toHaveBeenCalledTimes(1);
            const flash = screen.getByRole("list", { name: "iot.calibration.sitting.flash.title" });
            expect(within(flash).getByText("MiniPAR 01")).toBeInTheDocument();
            expect(
              screen.getAllByText("iot.calibration.sitting.step.registered.done"),
            ).toHaveLength(1);
            expect(register.callCount).toBe(1);
          });
        });

        it("opens nothing again when the wizard closes during a flash", async () => {
          const connections = plugMiniPar("a4cf12aa93b0", "1.3.0");
          const flashEnd = Promise.withResolvers<MemberFlashed>();
          flashes.script = () => flashEnd.promise;
          const { unmount } = render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
          await openConnect();
          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );
          await waitFor(() => {
            expect(flashes.calls).toHaveLength(1);
          });

          unmount();
          flashEnd.resolve({
            end: { kind: "succeeded", version: "1.4.0" },
            unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: fakePort() }),
          });
          await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

          expect(connections.connect).not.toHaveBeenCalled();
        });

        it("measures a unit on a newer release than the one picked, unflashed, saying why", async () => {
          plugMiniPar("a4cf12aa93b0", "1.5.0");
          renderSitting();
          await openConnect();

          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );

          expect(
            await screen.findByText("iot.calibration.sitting.step.flashed.skipped"),
          ).toBeInTheDocument();
          expect(
            screen.getAllByText("errors.reason.RELEASE_OLDER_THAN_UNIT:v1.4.0:1.5.0").length,
          ).toBeGreaterThan(0);
          expect(flashes.calls).toEqual([]);
          await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
          await answerThreePoints();
          expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
        });

        it("waits for the releases before a unit is flashed or measured", async () => {
          const releases = Promise.withResolvers<undefined>();
          server.mount(contract.iot.listIotFirmwareReleases, {
            body: { releases: [RELEASE] },
            unblock: releases.promise,
          });
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          renderSitting();
          await openConnect();

          expect(
            await screen.findByRole("button", { name: "iot.calibration.cta.next" }),
          ).toBeDisabled();
          releases.resolve(undefined);

          expect(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          ).toBeEnabled();
        });

        it("measures each unit unflashed when the releases cannot be read, saying why", async () => {
          server.mount(
            contract.iot.listIotFirmwareReleases,
            releasesNotFound("GITHUB_RELEASES_FAILED"),
          );
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          renderSitting();
          await openConnect();

          expect(
            await screen.findByText("iot.groups.bench.flash.releasesLoadError:MiniPAR"),
          ).toBeInTheDocument();
          await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
          await answerThreePoints();

          expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
          expect(
            screen.getByText("iot.calibration.sitting.step.flashed.skipped"),
          ).toBeInTheDocument();
          expect(screen.getByText("errors.reason.RELEASES_NOT_READ:MiniPAR")).toBeInTheDocument();
          expect(flashes.calls).toEqual([]);
        });

        it("holds nothing and notes nothing for a family whose releases the server cannot serve", async () => {
          server.mount(contract.iot.listIotFirmwareReleases, releasesNotFound("NOT_FOUND"));
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          renderSitting();

          await openConnect();
          expect(
            await screen.findByText(/iot\.groups\.bench\.flash\.ineligible\.noFirmware/),
          ).toBeInTheDocument();
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.cta.next" }),
          );
          await answerThreePoints();

          expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
          expect(screen.queryByText("iot.calibration.sitting.step.flashed.skipped")).toBeNull();
          expect(flashes.calls).toEqual([]);
        });

        // Releases that arrive after a start that failed can still be flashed.
        it("notes no skipped flash while the draft could not be checked, and nothing was started", async () => {
          mountProcedure(createCalibrationDefinitionDetail(DEFINITION));
          server.mount(contract.iot.listIotFirmwareReleases, { status: 500, body: {} });
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          render(
            <CalibrationWizard
              family="minipar"
              presetDefinitionId={DEFINITION_ID}
              runsDraft
              onClose={vi.fn()}
            />,
          );
          await screen.findByText("iot.groups.bench.flash.releasesLoadError:MiniPAR");

          server.use(
            http.get(`${API_URL}/api/v1/calibration-definitions/:definitionId`, () =>
              HttpResponse.error(),
            ),
          );
          await pressNext();
          await screen.findByText("iot.calibration.connect.draftUnchecked");
          expect(screen.queryByText("iot.calibration.sitting.step.flashed.skipped")).toBeNull();

          mountProcedure(createCalibrationDefinitionDetail(DEFINITION));
          await pressNext();
          expect(
            await screen.findByText("iot.calibration.sitting.step.flashed.skipped"),
          ).toBeInTheDocument();
        });

        it("holds a unit's flash while its device was not read, and asks again", async () => {
          server.mount(contract.iot.getIotDevice, { status: 500, body: {} });
          mountUnitLookup();
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          renderSitting();
          await openConnect();

          expect(
            await screen.findByText("iot.calibration.connect.deviceUnread"),
          ).toBeInTheDocument();
          expect(
            screen.getByRole("button", { name: "iot.calibration.sitting.flash.start:v1.4.0" }),
          ).toBeDisabled();

          mountDeviceAccess();
          await userEvent.click(
            screen.getByRole("button", { name: "iot.devices.unitLookup.retry" }),
          );

          await waitFor(() =>
            expect(
              screen.getByRole("button", { name: "iot.calibration.sitting.flash.start:v1.4.0" }),
            ).toBeEnabled(),
          );
        });

        it("neither flashes nor measures a unit its operator only views", async () => {
          mountDeviceAccess(createCapabilities({ canManage: false }));
          plugMiniPar("a4cf12aa93b0", "1.3.0");
          renderSitting();
          await openConnect();

          expect(
            await screen.findByText("iot.calibration.sitting.step.recorded.failed"),
          ).toBeInTheDocument();
          expect(
            screen.getByRole("button", { name: "iot.calibration.sitting.flash.start:v1.4.0" }),
          ).toBeDisabled();
          expect(flashes.calls).toEqual([]);
        });
      });

      describe("a unit that answers nothing", () => {
        beforeEach(() => {
          switchedOn.families = ["ambit", "minipar"];
          // The unit keeps its port through the read.
          vi.spyOn(SerialUnitRestart.prototype, "awaitPort").mockResolvedValue(undefined);
          Object.defineProperty(navigator, "serial", {
            value: { getPorts: () => Promise.resolve([]) },
            configurable: true,
          });
        });

        afterEach(() => {
          boots.identity = undefined;
          boots.ports = [];
          Reflect.deleteProperty(navigator, "serial");
        });

        /** What a unit with no firmware leaves: a connection no family's probe recognised. */
        function plugSilentUnit(id = "conn-1", port = fakePort()) {
          const console = miniparConsole([420, 150, 8.33]);
          const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
          driver.initialize(console.transport);
          return mountConnections({
            connections: [
              {
                id,
                label: "Device",
                family: "generic",
                identity: { family: "generic", raw: {} },
                driver,
                port,
              },
            ],
          });
        }

        it("reads it in its bootloader, registers it by its chip's MAC, puts it in the group and flashes it on that port", async () => {
          const connections = plugSilentUnit();
          const handed = connections.connections[0]?.port;
          // Releasing the unit closes its connection, so the flash can only take the port read.
          vi.mocked(connections.disconnectAll).mockImplementation(() => {
            mountConnections({ connect: connections.connect });
            return Promise.resolve();
          });
          boots.identity = { outcome: "identified", mac: NEW_DEVICE.serialNumber };
          let registered: typeof NEW_DEVICE | null = null;
          server.mount(contract.iot.listIotDevices, {
            body: () => (registered === null ? [REGISTERED] : [REGISTERED, registered]),
          });
          server.mount(contract.iot.lookupIotDevice, {
            body: (call: SpyCall) => ({
              device:
                registered !== null &&
                serialsMatch(call.query.serialNumber, registered.serialNumber, "minipar")
                  ? registered
                  : null,
            }),
          });
          const register = server.mount(contract.iot.registerIotDevice, {
            status: 201,
            body: () => {
              registered = NEW_DEVICE;
              return NEW_DEVICE;
            },
          });
          const members = mountMembers();
          const returned = fakePort();
          flashes.script = () =>
            Promise.resolve({
              end: { kind: "succeeded", version: "1.4.0" },
              unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: returned }),
            });
          renderSitting();
          await openConnect();
          await pickTray("Tray 7");

          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.sitting.boot.read" }),
          );

          expect(
            await screen.findByText(
              `iot.calibration.sitting.boot.identified:${NEW_DEVICE.serialNumber}`,
            ),
          ).toBeInTheDocument();
          expect(boots.ports).toEqual([handed]);
          await waitFor(() => {
            expect(register.body).toMatchObject({ serialNumber: NEW_DEVICE.serialNumber });
          });
          await waitFor(() => {
            expect(members.body).toEqual({ deviceIds: [NEW_DEVICE.id] });
          });

          const flash = await screen.findByRole("button", {
            name: "iot.calibration.sitting.flash.start:v1.4.0",
          });
          await waitFor(() => {
            expect(flash).toBeEnabled();
          });
          await userEvent.click(flash);

          expect(
            await screen.findByText("iot.calibration.sitting.step.flashed.done"),
          ).toBeInTheDocument();
          expect(flashes.calls).toEqual([
            {
              deviceId: NEW_DEVICE.id,
              serialNumber: NEW_DEVICE.serialNumber,
              release: "v1.4.0",
              port: handed,
            },
          ]);
          expect(connections.connect).toHaveBeenCalledWith("serial", returned);
        });

        it("holds Connect while a unit is read in its bootloader, and leaves the instruments' buttons live", async () => {
          mountProcedure(AUTOMATED_DEFINITION);
          const connections = plugSilentUnit();
          vi.mocked(connections.disconnectAll).mockImplementation(() => {
            mountConnections({ connect: connections.connect });
            return Promise.resolve();
          });
          const answered = Promise.withResolvers<BenchIdentity>();
          boots.identity = answered.promise;
          renderSitting();
          await openConnect();
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.sitting.boot.read" }),
          );

          const connect = await screen.findByRole("button", {
            name: "iot.calibration.connect.action",
          });
          expect(connect).toBeDisabled();
          for (const role of screen.getAllByRole("button", {
            name: "iot.calibration.connect.roleAction",
          })) {
            expect(role).toBeEnabled();
          }

          answered.resolve({
            outcome: "refused",
            refusal: { code: "BOOTLOADER_NO_ANSWER", values: {} },
          });
          await waitFor(() => {
            expect(connect).toBeEnabled();
          });
        });

        it("says why its bootloader did not answer, and offers the next unit", async () => {
          plugSilentUnit();
          boots.identity = {
            outcome: "refused",
            refusal: { code: "BOOTLOADER_NO_ANSWER", values: {} },
          };
          renderSitting();
          await openConnect();

          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.sitting.boot.read" }),
          );

          expect(
            await screen.findByText(/errors\.reason\.BOOTLOADER_NO_ANSWER/),
          ).toBeInTheDocument();
          expect(flashes.calls).toEqual([]);
          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
          );
          await waitFor(() => {
            expect(screen.queryByText(/errors\.reason\.BOOTLOADER_NO_ANSWER/)).toBeNull();
          });
        });

        it("reads a second silent unit again, rather than by the first one's MAC", async () => {
          const connections = plugSilentUnit();
          const first = connections.connections[0]?.port;
          const second = fakePort();
          releasesTo(connections, () => {
            plugSilentUnit("conn-2", second);
          });
          const lookup = server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
          boots.identity = { outcome: "identified", mac: "FF:EE:DD:CC:BB:AA" };
          renderSitting();
          await openConnect();
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.sitting.boot.read" }),
          );
          await screen.findByText("iot.calibration.sitting.boot.identified:FF:EE:DD:CC:BB:AA");

          boots.identity = { outcome: "identified", mac: "11:22:33:44:55:66" };
          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.connect.action" }),
          );
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.sitting.boot.read" }),
          );

          expect(
            await screen.findByText("iot.calibration.sitting.boot.identified:11:22:33:44:55:66"),
          ).toBeInTheDocument();
          expect(boots.ports).toEqual([first, second]);
          await waitFor(() => {
            expect(lookup.calls.at(-1)?.query).toMatchObject({ serialNumber: "11:22:33:44:55:66" });
          });
        });

        it("drops a read that ends after the tray went on to another unit", async () => {
          // The unit comes back from its failed flash with no firmware, and the next one is like it.
          releasesTo(plugMiniPar("a4cf12aa93b0", "1.3.0"), () => {
            releasesTo(plugSilentUnit(), () => {
              plugSilentUnit("conn-2");
            });
          });
          flashes.script = () =>
            Promise.resolve({
              end: {
                kind: "failed",
                reason: { code: "FLASH_WRITE_FAILED", values: {} },
                step: "write",
              },
              unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: fakePort() }),
            });
          renderSitting();
          await openConnect();
          await userEvent.click(
            await screen.findByRole("button", {
              name: "iot.calibration.sitting.flash.start:v1.4.0",
            }),
          );
          await screen.findByText("iot.calibration.sitting.step.flashed.failed");

          const answered = Promise.withResolvers<BenchIdentity>();
          boots.identity = answered.promise;
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.sitting.boot.read" }),
          );
          await screen.findByText("iot.calibration.sitting.boot.reading");

          await userEvent.click(
            screen.getByRole("button", { name: "iot.calibration.sitting.nextUnit" }),
          );
          await userEvent.click(
            await screen.findByRole("button", { name: "iot.calibration.connect.action" }),
          );
          await act(async () => {
            answered.resolve({ outcome: "identified", mac: "FF:EE:DD:CC:BB:AA" });
            await answered.promise;
          });

          expect(
            await screen.findByRole("button", { name: "iot.calibration.sitting.boot.read" }),
          ).toBeInTheDocument();
          expect(screen.queryByText(/iot\.calibration\.sitting\.boot\.identified/)).toBeNull();
        });

        it("is not read in its bootloader when the sitting flashes nothing", async () => {
          switchedOn.families = ["ambit"];
          plugSilentUnit();
          renderSitting();
          await openConnect();

          expect(
            await screen.findByText("iot.calibration.sitting.prepare.flashTitle"),
          ).toBeInTheDocument();
          expect(
            screen.queryByRole("button", { name: "iot.calibration.sitting.boot.read" }),
          ).toBeNull();
        });
      });
    });
  });
});
