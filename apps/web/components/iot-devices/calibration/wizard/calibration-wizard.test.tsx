import { referencePort, supplyPort } from "@/hooks/iot/useCalibrationRig/bench-ports";
import { useIotConnections } from "@/hooks/iot/useIotConnections/useIotConnections";
import {
  createCalibrationDefinition,
  createCalibrationDefinitionSummary,
  createCalibrationRun,
  createDeviceCalibration,
  createIotDevice,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, render, screen, waitFor, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { zAmbitDeviceState } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { ITransportAdapter } from "@repo/iot";
import {
  AmbitDriver,
  KIPRIM_COMMANDS,
  KiprimDcSource,
  MiniParDriver,
  MicroPythonParReference,
} from "@repo/iot";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationWizard } from "./calibration-wizard";

vi.mock("@/hooks/iot/useIotConnections/useIotConnections", () => ({
  useIotConnections: vi.fn(),
}));

const mockOpenSerialPort = vi.fn<() => Promise<ITransportAdapter>>();

vi.mock("@/hooks/iot/useIotCommunication/useIotCommunication", () => ({
  openSerialPort: () => mockOpenSerialPort(),
}));

// Plotly has no business in jsdom; the chart's own tests cover what it is given. Mocked at
// the wrapper, because that is where the dynamic import happens, and so that a chart added
// to the capture or the review later costs this suite nothing.
vi.mock("@/components/charts/scatter-chart", () => ({
  ScatterChart: () => <div data-testid="scatter" />,
}));

vi.mock("@/components/iot-devices/calibration/result/calibration-block-chart", () => ({
  CalibrationBlockChart: () => <div data-testid="block-chart" />,
}));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";
const SERIAL = "A4:CF:12:AA:93:B0";

/**
 * A MiniPAR console: `par_raw` answers a reading, calibration writers echo
 * the value and the readback reports what they stored. Every line the wizard
 * sends is kept so the test can assert the exact console traffic a bench
 * session produces.
 */
function miniparConsole(
  readings: number[],
  calibratedPar = 398.1,
  /** What the unit keeps of a name it is sent; a faithful one keeps all of it. */
  keepName = (name: string) => name,
  storedName = "Bench-7",
) {
  const sent: string[] = [];
  const queue = [...readings];
  const stored = { slope: 1, intercept: 0, name: storedName };
  let deliver: ((data: string) => void) | undefined;

  function reply(line: string): string {
    const [command, value] = line.split(",");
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

/** MiniPAR firmware names no unit, so `deviceId` is only set where identity is the subject. */
function attachMiniPar(readings: number[], deviceId?: string) {
  const console = miniparConsole(readings);
  const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
  driver.initialize(console.transport);
  mountConnections({
    connections: [
      {
        id: "conn-1",
        label: "MiniPAR",
        family: "minipar",
        identity: { family: "minipar", deviceId, raw: {} },
        driver,
      },
    ],
  });
  return console;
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

/** Choose the procedure, pass the connect step, and answer all three points. */
async function captureThreePoints() {
  await userEvent.click(await screen.findByRole("radio"));
  await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
  await screen.findByText("iot.calibration.connect.connected");
  await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));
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

// Each test drives a whole procedure through the wizard, about a second locally and several times
// that while CI runs every package's suite at once.
describe("CalibrationWizard", { timeout: 20_000 }, () => {
  beforeEach(() => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [createCalibrationDefinitionSummary({ id: DEFINITION_ID, family: "minipar" })],
    });
    server.mount(contract.iot.getCalibrationDefinition, { body: DEFINITION });
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
  });

  it("runs the manual MiniPAR procedure from choosing it to a confirmed, checked write", async () => {
    server.mount(contract.iot.getCalibrationDefinition, { body: DEFINITION_WITH_CHECK });
    const console = miniparConsole([420, 150, 8.33]);
    const driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    driver.initialize(console.transport);

    vi.mocked(useIotConnections).mockReturnValue({
      connections: [
        {
          id: "conn-1",
          label: "MiniPAR",
          ordinal: 1,
          family: "minipar",
          identity: { family: "minipar", name: "MiniPAR", firmwareVersion: "1.03", raw: {} },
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
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );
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
      postInfo: { helloReply: "MiniPAR,1.03", deviceName: "Bench-7" },
    });
    expect(reportSpy.calls[0].body).not.toHaveProperty("verification");
    expect(reportSpy.body).toMatchObject({
      writeResults: { par: { verified: true } },
      verification: { par_check: [{ par: 398.1, par_ref: 398.5 }] },
      postInfo: { helloReply: "MiniPAR,1.03", deviceName: "Bench-7" },
    });

    // The console saw three raw reads, both coefficient writers and their
    // readback, the identity read for the record, then the check's calibrated
    // read, in order.
    expect(console.sent).toEqual([
      "par_raw",
      "par_raw",
      "par_raw",
      "cal_par_slope,0.96",
      "cal_par_intercept,-1.08",
      "get_cal_par",
      "hello",
      "get_name",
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
    expect(console.sent).toEqual([]);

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
      expect(console.sent).toEqual(["par_raw"]);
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
    expect(device.sent).toEqual(["par_raw", "par_raw", "par_raw", "par_raw"]);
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
    expect(console.sent).toEqual(["par_raw", "par_raw", "par_raw"]);
    // On the device's own page the run is already where it is kept.
    expect(screen.queryByText(/iot\.calibration\.done\.keptOnDevice/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.done.close" }));
    expect(onClose).toHaveBeenCalled();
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
      expect(vi.mocked(toast)).toHaveBeenCalledWith({
        title: "iot.calibration.review.approveFailed",
        variant: "destructive",
      });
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
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );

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
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );

    expect(await screen.findByText("iot.calibration.write.failed")).toBeInTheDocument();
    await waitFor(() => {
      expect(reportSpy.called).toBe(true);
    });
    expect(screen.queryByRole("button", { name: "iot.calibration.write.skip" })).toBeNull();
    expect(screen.getByRole("button", { name: "iot.calibration.done.close" })).toBeInTheDocument();
  });

  // The coefficients are already on the device when the operator walks away
  // from the check; the write is recorded as it stands, without a verification.
  it("records the write without a check when the operator declines it", async () => {
    server.mount(contract.iot.getCalibrationDefinition, { body: DEFINITION_WITH_CHECK });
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
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );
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
      server.mount(contract.iot.getCalibrationDefinition, { body: AUTOMATED_DEFINITION });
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
      expect(device.sent).toEqual(["par_raw", "par_raw", "par_raw"]);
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
      expect(device.sent).toEqual([]);
      expect(screen.queryByRole("button", { name: "iot.calibration.prompt.continue" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "iot.calibration.capture.retry" }),
      ).toBeInTheDocument();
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
    expect(device.sent).toEqual(["par_raw", "par_raw", "par_raw"]);

    const createSpy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    await userEvent.click(
      screen.getByRole("button", { name: "iot.calibration.capture.retrySubmit" }),
    );

    await screen.findByRole("button", { name: "iot.calibration.review.approve" });
    // The same three readings, off the same three reads: the bench was not run again.
    expect(device.sent).toEqual(["par_raw", "par_raw", "par_raw"]);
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

    it("leaves the serial out for a family whose firmware names no unit", async () => {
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
  });

  describe("a refusal from the platform", () => {
    const serials = { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" };
    const unitMismatchSentence = "errors.reason.UNIT_MISMATCH:A4:CF:12:AA:93:B0:a4cf12aa93b1";

    function refusal(code: string, message: string, details?: unknown) {
      return { defined: false, code: "BAD_REQUEST", status: 400, message, data: { code, details } };
    }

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
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.write.action" }),
      );

      expect(await screen.findByText(unitMismatchSentence)).toBeInTheDocument();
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
    await userEvent.click(
      await screen.findByRole("button", { name: "iot.calibration.write.action" }),
    );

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
      return screen.findByRole("button", { name: "iot.calibration.write.action" });
    }

    function consoleTraffic(sent: string[]): string[] {
      return sent.filter((line) => line !== "hello");
    }

    function restartsIn(sent: string[]): number {
      return sent.filter((line) => line === "reboot").length;
    }

    beforeEach(() => {
      server.mount(contract.iot.getCalibrationDefinition, { body: AMBIT_DEFINITION });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    // The Connect restart already printed the name the unit holds; only the readback costs another.
    it("shows the name the Connect restart read and restarts once more to read the new one back", async () => {
      server.mount(contract.iot.getCalibrationDefinition, { body: namingDefinition("ambit") });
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
      server.mount(contract.iot.getCalibrationDefinition, { body: namingDefinition("ambit") });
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

      await userEvent.click(await captureAndApprove());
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

    // A second restart would keep the write step spinning for another 20 seconds, for a unit
    // that has already failed to come back once.
    it("leaves the state after the write out when the readback restart never comes back", async () => {
      const console = await attachAmbit({ restarts: [null, ""] });
      const { reportSpy } = mountAmbitSession();
      renderAmbitWizard();
      const writeButton = await captureAndApprove();

      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
      await userEvent.click(writeButton);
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

      await userEvent.click(await captureAndApprove());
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
    it("connects, writes the approved calibration and records it", async () => {
      const device = attachMiniPar([]);
      const applied = createDeviceCalibration({ deviceId: DEVICE_ID, writtenToDeviceAt: null });
      const reportSpy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
        body: { ...applied, writtenToDeviceAt: "2026-09-02T09:00:00.000Z" },
      });
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          writeSession={{ calibration: applied, definitionId: DEFINITION_ID }}
          onClose={vi.fn()}
        />,
      );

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

      expect(await screen.findByText("iot.calibration.write.verified")).toBeInTheDocument();
      await waitFor(() => {
        expect(reportSpy.called).toBe(true);
      });
      expect(reportSpy.params.calibrationId).toBe(applied.id);
      expect(device.sent).toContain("get_cal_par");
    });

    // The name step is a capture step, and this session never runs the capture.
    it("is not held back by a name it never sends", async () => {
      server.mount(contract.iot.getCalibrationDefinition, { body: namingDefinition("minipar") });
      attachMiniPar([]);
      const applied = createDeviceCalibration({ deviceId: DEVICE_ID, writtenToDeviceAt: null });
      render(
        <CalibrationWizard
          deviceId={DEVICE_ID}
          family="minipar"
          serialNumber={SERIAL}
          deviceName="Bench,7"
          writeSession={{ calibration: applied, definitionId: DEFINITION_ID }}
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
  });

  // A sitting binds the rig once and passes many units through it, so it neither asks which
  // device is coming nor decides anything between them.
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
      server.mount(contract.iot.getCalibrationDefinition, { body: namingDefinition("minipar") });
    });

    it("writes the record's name once the operator confirms it over the unit's own, and records both", async () => {
      const console = attachMiniPar([]);
      const createSpy = mountRun();
      renderNamingWizard("Greenhouse PAR 7");

      await startRun();

      expect(await screen.findByText("iot.calibration.prompt.confirmName")).toBeInTheDocument();
      expect(screen.getByText("Bench-7")).toBeInTheDocument();
      expect(screen.getByText("Greenhouse PAR 7")).toBeInTheDocument();
      expect(console.sent).toEqual(["get_name"]);

      await userEvent.click(
        screen.getByRole("button", { name: "iot.calibration.prompt.writeName" }),
      );

      await waitFor(() => expect(createSpy.called).toBe(true));
      expect(createSpy.body).toMatchObject({
        payload: { unit_name: [{ name: "Greenhouse PAR 7" }] },
        unitName: { before: "Bench-7", after: "Greenhouse PAR 7" },
      });
      expect(console.sent).toEqual(["get_name", "set_name,Greenhouse PAR 7", "get_name"]);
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
      expect(console.sent).toEqual(["get_name"]);
      expect(createSpy.called).toBe(false);
    });

    it("fails the step with both names when the unit reads back another", async () => {
      const console = miniparConsole([], 398.1, (name) => name.slice(0, 10));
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
      const console = miniparConsole([], 398.1, (name) => name, "NoName");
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
        expect(console.sent).toEqual([]);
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

  describe("a sitting, with no device named up front", () => {
    const REGISTERED = createIotDevice({
      deviceType: "minipar",
      serialNumber: "A4:CF:12:AA:93:B0",
      name: "Bench MiniPAR",
    });

    function renderSitting() {
      render(<CalibrationWizard family="minipar" onClose={vi.fn()} />);
    }

    beforeEach(() => {
      server.mount(contract.iot.listIotDevices, { body: [REGISTERED] });
      server.mount(contract.iot.createCalibrationRun, {
        status: 201,
        body: createCalibrationRun({ deviceId: REGISTERED.id, definitionId: DEFINITION_ID }),
      });
    });

    it("records the unit the port named and stops short of deciding anything", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();

      expect(await screen.findByText("iot.calibration.sitting.recorded")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "iot.calibration.review.approve" })).toBeNull();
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

    it("offers the sitting's runs for review once at least one is recorded", async () => {
      attachMiniPar([420, 150, 8.33], "a4cf12aa93b0");
      renderSitting();

      await captureThreePoints();
      await userEvent.click(
        await screen.findByRole("button", { name: "iot.calibration.sitting.review" }),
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
        await screen.findByRole("button", { name: "iot.calibration.sitting.review" }),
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

    // An Ambit's MAC costs a reboot to read, so that family is named by the operator instead.
    it("asks which device a unit is when the port cannot name it", async () => {
      attachMiniPar([420, 150, 8.33]);
      renderSitting();

      await userEvent.click(await screen.findByRole("radio"));
      await userEvent.click(screen.getByRole("button", { name: "iot.calibration.cta.next" }));

      expect(await screen.findByText("iot.calibration.sitting.whichDevice")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.calibration.cta.next" })).toBeDisabled();
    });

    // A MiniPAR reports no serial, so every one is named by hand; it still counts as done.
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
      server.mount(contract.iot.getCalibrationDefinition, { body: namingDefinition("minipar") });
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
  });
});
